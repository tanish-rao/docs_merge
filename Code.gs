function onOpen() {
  DocumentApp.getUi()
    .createMenu('Git Merge')
    .addItem('Open Merge Tool', 'showMergeSidebar')
    .addToUi();
}

function showMergeSidebar() {
  const html = HtmlService.createHtmlOutputFromFile('Sidebar')
    .setTitle('Docs Git Merge')
    .setWidth(380);
  DocumentApp.getUi().showSidebar(html);
}

/**
 * Fetches all tabs in the current document along with their plain text.
 */
function getDocumentTabs() {
  const doc = DocumentApp.getActiveDocument();
  const tabs = doc.getTabs();
  const result = [];

  function extractTabs(tabList) {
    for (const tab of tabList) {
      const docTab = tab.asDocumentTab();
      const bodyText = docTab.getBody().getText();
      result.push({
        id: tab.getId(),
        title: tab.getTitle(),
        text: bodyText,
        wordCount: bodyText.trim() ? bodyText.trim().split(/\s+/).length : 0
      });
      const childTabs = tab.getChildTabs();
      if (childTabs && childTabs.length > 0) {
        extractTabs(childTabs);
      }
    }
  }

  extractTabs(tabs);
  return result;
}

/**
 * Computes Jaccard similarity (0 to 1) between two texts based on unique words.
 */
function computeSimilarity(textA, textB) {
  const tokenize = (str) => new Set(
    str.toLowerCase().replace(/[^\w\s]/g, '').split(/\s+/).filter(Boolean)
  );
  const setA = tokenize(textA);
  const setB = tokenize(textB);
  if (setA.size === 0 && setB.size === 0) return 1;
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const word of setA) {
    if (setB.has(word)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return intersection / union;
}

/**
 * Splits text into paragraph groups, then into sentence units tagged with `paraEnd`.
 */
function splitSentencesWithBreaks(text) {
  const rawParagraphs = text
    .split(/\n\s*\n+|\n+/)
    .map(p => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const units = [];
  const abbrPattern = '(?<!\\b(?:Dr|Mr|Ms|Mrs|Prof|Sr|Jr|vs|etc|e\\.g|i\\.e))';
  const sentRegex = new RegExp(abbrPattern + '\\.(?=\\s+|$)|(?<=[.!?])(?=\\s+|$)');

  for (const para of rawParagraphs) {
    // Split on sentence boundaries while keeping terminal punctuation
    const parts = [];
    let remaining = para;
    let match;

    while (remaining.length > 0) {
      match = remaining.match(sentRegex);
      if (!match) {
        parts.push(remaining.trim());
        break;
      }
      const endIdx = match.index + match[0].length;
      const chunk = remaining.slice(0, endIdx).trim();
      if (chunk) parts.push(chunk);
      remaining = remaining.slice(endIdx).trim();
    }

    parts.forEach((sent, idx) => {
      units.push({
        text: sent,
        paraEnd: idx === parts.length - 1
      });
    });
  }

  return units;
}

/**
 * Compares two tabs sentence-by-sentence while preserving paragraph boundaries.
 */
function diffTabs(baseTabId, incomingTabId, similarityThreshold = 0.35, sentenceMatchCutoff = 0.75) {
  const tabs = getDocumentTabs();
  const baseTab = tabs.find(t => t.id === baseTabId);
  const incomingTab = tabs.find(t => t.id === incomingTabId);

  if (!baseTab || !incomingTab) {
    throw new Error('Could not find one or both selected tabs.');
  }

  const similarity = computeSimilarity(baseTab.text, incomingTab.text);
  const baseUnits = splitSentencesWithBreaks(baseTab.text);
  const incUnits = splitSentencesWithBreaks(incomingTab.text);

  const isMatch = (a, b) => a.text === b.text || computeSimilarity(a.text, b.text) >= sentenceMatchCutoff;

  const m = baseUnits.length;
  const n = incUnits.length;
  const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (isMatch(baseUnits[i], incUnits[j])) {
        dp[i][j] = 1 + dp[i + 1][j + 1];
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const hunks = [];
  let i = 0, j = 0;

  while (i < m || j < n) {
    if (i < m && j < n && isMatch(baseUnits[i], incUnits[j])) {
      const chosenText = baseUnits[i].text === incUnits[j].text ? baseUnits[i].text : incUnits[j].text;
      const chosenParaEnd = incUnits[j].paraEnd;
      hunks.push({
        type: 'equal',
        base: baseUnits[i].text,
        incoming: chosenText,
        baseParaEnd: baseUnits[i].paraEnd,
        incomingParaEnd: chosenParaEnd
      });
      i++;
      j++;
    } else if (i < m && j < n && dp[i + 1][j] === dp[i][j + 1]) {
      hunks.push({
        type: 'conflict',
        base: baseUnits[i].text,
        incoming: incUnits[j].text,
        baseParaEnd: baseUnits[i].paraEnd,
        incomingParaEnd: incUnits[j].paraEnd
      });
      i++;
      j++;
    } else if (j < n && (i === m || dp[i][j + 1] >= dp[i + 1][j])) {
      hunks.push({
        type: 'add',
        base: '',
        incoming: incUnits[j].text,
        baseParaEnd: false,
        incomingParaEnd: incUnits[j].paraEnd
      });
      j++;
    } else {
      hunks.push({
        type: 'delete',
        base: baseUnits[i].text,
        incoming: '',
        baseParaEnd: baseUnits[i].paraEnd,
        incomingParaEnd: false
      });
      i++;
    }
  }

  return {
    similarity: Math.round(similarity * 100),
    isSimilarEnough: similarity >= similarityThreshold,
    baseTitle: baseTab.title,
    incomingTitle: incomingTab.title,
    hunks: hunks
  };
}

/**
 * Reconstructs real paragraphs from resolved sentence units and writes them to a tab.
 * Each element of `resolvedUnits` is `{ text: string, paraEnd: boolean }`.
 */
function applyMerge(targetTabId, resolvedUnits, createNewTab) {
  const doc = DocumentApp.getActiveDocument();
  let targetBody;

  if (createNewTab) {
    const newTab = doc.addTab('Merged Draft (' + new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) + ')');
    targetBody = newTab.asDocumentTab().getBody();
  } else {
    const tab = doc.getTab(targetTabId);
    if (!tab) throw new Error('Target tab not found.');
    targetBody = tab.asDocumentTab().getBody();
  }

  const paragraphs = [];
  let currentParaParts = [];

  for (const unit of resolvedUnits) {
    if (!unit || !unit.text) continue;
    currentParaParts.push(unit.text);
    if (unit.paraEnd) {
      paragraphs.push(currentParaParts.join(' ').replace(/\s+/g, ' ').trim());
      currentParaParts = [];
    }
  }

  if (currentParaParts.length > 0) {
    paragraphs.push(currentParaParts.join(' ').replace(/\s+/g, ' ').trim());
  }

  if (paragraphs.length === 0) {
    paragraphs.push('');
  }

  targetBody.clear();
  paragraphs.forEach((paraText, idx) => {
    if (idx === 0) {
      targetBody.getChild(0).asParagraph().setText(paraText);
    } else {
      targetBody.appendParagraph(paraText);
    }
  });

  return 'Merge applied with paragraph breaks preserved!';
}
