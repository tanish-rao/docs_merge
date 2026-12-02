# docs_merge

A git-style merge tool for Google Docs, built in Google Apps Script. It compares different tabs in a Google Doc, shows the differences, and proposes merges.

## How it works

- **Similarity check** — `Code.gs` reads all document tabs via the DocumentApp Tabs API and scores how related two tabs are with a bag-of-words Jaccard similarity (default threshold 35%).
- **Sentence-level diff** — tabs are aligned with a Longest Common Subsequence (LCS) diff at the sentence level. Sentences count as matched when their Jaccard similarity is ≥ 0.75, so slight rephrases don't show up as conflicts.
- **Paragraph-break preservation** — each sentence is tagged with a `paraEnd` flag, so merged output keeps real paragraph breaks.
- **Sidebar UI** — `Sidebar.html` provides dropdowns to pick a base tab and an incoming tab, a similarity threshold, a red/green diff view, and Accept / Reject / Both buttons, with an option to write the merged result to a new tab.

## Files

- `Code.gs` — server-side Apps Script: tab reading, similarity, diffing, and merge application.
- `Sidebar.html` — the sidebar interface shown inside Google Docs.

## Setup

1. Open the Google Doc you want to use it in, then go to **Extensions > Apps Script**.
2. Replace the contents of `Code.gs` with the `Code.gs` file from this repo.
3. Add an HTML file named `Sidebar` and paste in `Sidebar.html`.
4. Save, reload the Doc, and open **Git Merge > Open Merge Tool**. Grant permissions when prompted.

The script is container-bound to that one document — it persists in that Doc, but does not appear in other Docs unless you add it there too.

## Source

Code originally developed in a Gemini conversation ("Google Docs Git Merge", Dec 1, 2026): https://share.gemini.google/3SoxYqUxApis
