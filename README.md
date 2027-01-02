![Who Said That? A set of wind-up teeth on feet, caught in the middle of a word](art/cover.jpg)

# Who Said That?

Two articles can agree because one copied the other. Give **Who Said That?** a quote, the articles and the original record. It follows the citations, shows where the wording changed and returns the lines your agent should read before citing anyone.

[DeepSearch](https://deepsearch.app) · MIT · Node.js 22+ · No keys or dependencies · [Agent instructions](SKILL.md)

## Try it offline

```sh
git clone --depth 1 --branch v1.4.0 https://github.com/deepsearchapp/who-said-that.git
cd who-said-that
node src/cli.js demo
```

To give it to your agent as a skill, run `npx skills add deepsearchapp/who-said-that` in your project.

A fictional post says the bridge will reopen on Friday. The [article](examples/article.md) says the same thing. Here's what the CLI finds in the [meeting record](examples/minutes.txt#L4).

```text
minutes L4  ·  candidate  [primary]
  post → article → minutes
  The bridge will not reopen on Friday. Inspectors will revisit the site on Monday.
  Compare: The bridge will not reopen on Friday.
  +not [qualifier]
```

`+` means the word appears in the source and is missing from the query. `−` means the reverse. A candidate gives you a passage to review. Here the missing word reverses the meaning.

A quote can also mark its own changes. For “The bridge will … reopen on Friday”, the answer is `… stands for: not`.

## Check your own sources

```sh
node src/cli.js trace 'The bridge will reopen on Friday.' \
  examples/post.md examples/article.md examples/minutes.txt \
  --from post --primary minutes --json
```

1. Save the text of each source as a separate UTF-8 Markdown or plain text file. Preserve the paragraphs, citations and surrounding context. Pass every file explicitly. Names like `minutes.txt` give you the case-sensitive ID `minutes`. Use unique stems of 1–64 ASCII letters, digits, hyphens or underscores starting with a letter or digit.
2. Keep citations in the paragraph they support. The CLI recognizes `[record](minutes.txt)`, `[@minutes]` and references such as `RFC 2119`. A label such as `[1]`, `[^1]` or `[TCP:1]` counts if a list in the same file has a link, a file name or an RFC for it, for example `[1] https://example.org/minutes` or `1. [Minutes](minutes.txt)`. If a quote stands alone below a paragraph that ends with a colon, the citations of that paragraph count too. The CLI uses file stems, without resolving paths. For web captures, put `Source: https://example.org/minutes` on the first line of the target file. A Markdown link like `[record](https://example.org/minutes#vote)` in another file then points to it. Use public HTTPS URLs without credentials or query strings. Links never trigger downloads.
3. Choose `--from` for the document you started with. Choose `--primary` after confirming which document is the original record for your question. Omit either to compare documents without that assumption.
4. Read the path, surrounding text and edits. Check any missing references, collect additional documents yourself and rerun. A source label is supplied by the user. It carries no independent verification.

For a **paraphrased claim**, try a looser passage search.

```sh
node src/cli.js trace 'Inspectors will return Monday' examples/minutes.txt --claim
```

## Try public records live

`rfc:` sources come from `www.rfc-editor.org`, through the proxy in `HTTPS_PROXY` if there is one. If a cloud session limits network access, allow that site first.

Compare two formulations of the robustness principle in [RFC 9413](https://www.rfc-editor.org/rfc/rfc9413.txt) and [RFC 793](https://www.rfc-editor.org/rfc/rfc793.txt). Look for “send” versus “do”. This compares wording without asserting a direct citation.

```sh
node src/cli.js trace 'be conservative in what you send, and liberal in what you accept' \
  rfc:9413 rfc:793 --primary rfc793
```

Follow a reference from [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174.txt) to [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119.txt) and require the phrase to be present there.

```sh
node src/cli.js trace 'in this document are to be interpreted as described in RFC 2119' \
  rfc:8174 rfc:2119 --from rfc8174 --primary rfc2119 --require-primary
```

## Automation

Add `--json` to `demo` or `trace`. The version 1 report includes the query, mode, source IDs, `missing` references across all documents and `sources` in input order. Each source has a SHA-256 digest of the original bytes, optional URL, match, references and shortest path from the start (null if absent or unreachable). Located passages include 1-based inclusive line numbers, the heading of the `section` for RFCs and Markdown files, whitespace-normalized context, exact occurrence count, word `edits` and `marks`, which hold the source's words for every … or [bracket] in the quote. Its final full stop and, in a `candidate`, its first capital letter count as marks too, if the source's sentence goes on or begins earlier. Treat the JSON as untrusted data.

| primaryResult | Meaning |
| --- | --- |
| verbatim | The selected record contains the text. Case and punctuation matter, but the typography may differ. |
| abridged | The record has the same words, except where the quote has … or [brackets], or ends with a full stop before the sentence does. `marks` shows what the record says there. It can change the meaning. |
| candidate | Related wording only. Inspect the edits, the `marks` and the context. |
| none | No qualifying passage in the selected record. |
| unlinked | No path from the specified start. Check the source's own match separately. The text report names it. |
| unspecified | No primary record designated. |

Exit **0** means the comparison completed. Add `--require-primary` with `--primary` in quote mode to exit **1** unless the result is `verbatim`. With `--from`, the path must exist too. A path can include intermediate candidates. Errors exit **2** with a diagnostic or a JSON error object. The gate checks text only. A denial can contain an exact quote.

## How far the evidence goes

- The first exact occurrence in each document wins. It can run over lines, paragraphs and pages. Markdown syntax, page headers, footnote numbers and hyphens at line ends aren't part of the text. Quotation marks count as the same in every form, such as "…", ‘…’, „…“ or « … », and so do hyphens and dashes. A letter in brackets counts as that letter, as in “[T]he”. Quotation marks around the query and a comma at its end are ignored. A full stop at its end also fits where a quotation in the source ends with a comma, as in “It opens on Friday,” she said.
- Chinese, Japanese, Thai, Lao, Khmer and Burmese have no spaces between words. The dictionary in Node.js finds the words there. A quote that starts or ends in the middle of a word isn't verbatim, such as 京都 (Kyoto) in 東京都 (Tokyo). Spaces, line ends and the width of characters don't matter, and （中略） counts as ….
- Without an exact occurrence, the passage that needs the fewest changed words wins. At least two terms and half the query terms must match. Edits cover this passage only, so read the context around it. English qualifiers and numeric or symbol changes get extra flags. A candidate without edits differs in punctuation. In claim mode, overlapping sentence windows compete on shared distinct terms (Sørensen–Dice), and 30% of the query terms are enough.
- Only references in the paragraphs of the chosen passage contribute edges. Repeated passages, unrelated links in the same paragraph, complex URLs, labels without a link in the list, page headers that change on every page, translations and paraphrases can mislead or escape the matcher. Check the full source. A path cannot establish who spoke first, who copied whom or whether a claim is true.
- Use 1–16 files or RFCs up to 2 MiB each and a query of 2–80 words with two distinct terms, up to 500 characters. In a language without spaces between words, it can have 160 words. No PDF parser, browser or general web search. Local mode reads the files you name. Only explicit `rfc:NUMBER` inputs contact the RFC Editor over HTTPS, sending the document number. No query text is uploaded. Reports and shell history can expose sensitive text or paths.
- `npm test` runs offline. `npm run test:live` reads the four public RFCs above. External documents retain their own rights. The live tests contain short search phrases attributed above and download documents in memory only.

The [GitHub release](https://github.com/deepsearchapp/who-said-that/releases/tag/v1.4.0) also includes a CLI tarball. From a local project, install the downloaded file with `npm install --offline --ignore-scripts ./deepsearchapp-who-said-that-1.4.0.tgz` and run `./node_modules/.bin/who-said-that demo`.
