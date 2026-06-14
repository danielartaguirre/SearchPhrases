# SearchPhrases

[https://leidwesen.github.io/SearchPhrases/](https://leidwesen.github.io/SearchPhrases/)

A responsive reference for every Pokémon GO search phrase — with top search,
category filters, a "known bugs" filter, copy-to-clipboard, shareable URLs, and a
light/dark theme. Static site, no build step.

## Maintaining the data

All phrase content lives in **`js/code.js`** — the data file. Edit the
`phraseData`, `friendData`, and `dexData` arrays (and `LANGUAGE_MAP` for
translations); the format is unchanged:

```js
// [Phrase, Output, Notes, Examples, isHeaderRow]
["cp{N}", "Pokemon with CP {N}", , "'cp-1500', 'cp2500-1501'"],
```

- A row with a truthy 5th value is a **category header** (drives the filter chips).
- Writing **`BUG`** anywhere in a row's Output or Notes automatically flags that
  phrase with a ⚠ icon and includes it in the "Bugs" filter — no extra markup needed.
- Notes/Output/Examples accept HTML (links, `<br>`, `<b>`…), exactly as before.

The user interface (search, filters, rendering, theming) lives in **`js/app.js`**
and **`css/styles.css`**. You normally never need to touch those to update content.

