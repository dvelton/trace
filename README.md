# Trace

Trace is a way to publish AI-assisted writing together with the author's verbatim prompts, pushbacks, and edits. Readers see the finished piece first. They can open any marked paragraph to see the messages that shaped it, or follow the conversation in order.

Try the site: https://dvelton.github.io/trace/

![Trace landing page and reader](assets/screenshot.png)

## How to use it

1. Finish writing in ChatGPT, Claude, Gemini, Copilot, or another AI chat.
2. Open the [Trace site](https://dvelton.github.io/trace/) and copy the closing prompt.
3. Paste that prompt into the same AI conversation.
4. Copy the plain-text Trace document the AI returns.
5. Paste it into the [Trace creator](https://dvelton.github.io/trace/create/).
6. Review the title, tool, messages, paragraph mappings, and parser warnings. You can edit, delete, or redact messages before sharing.
7. Generate the reader link.

No account or installation is required. New reader links store the compressed Trace document in the URL. For longer documents, the creator explains how to load a public Gist containing a `.trace` or `.txt` file.

## What readers can do

- Read the piece in Clean view.
- Open a paragraph in Annotated view to see its steering thread.
- Use Timeline view to follow the author's asks, pushbacks, and edits in order.
- Copy the clean text or a Markdown version with prompt disclosures.
- Download the source `.trace` file, a standalone HTML copy, or a share card PNG.

[Open an example Trace](https://dvelton.github.io/trace/examples/the-update.html).

## How it works

A Trace is a plain-text document with three parts:

- The final output.
- A session record containing the author's messages in chronological order.
- A unit record connecting each paragraph to the session message numbers that shaped it.

The site is static HTML, CSS, and JavaScript. It has no build step, runtime package dependencies, server, or account system. The [format guide](https://dvelton.github.io/trace/format/) documents the current schema and legacy compatibility.

## Local use

Clone the repository and serve the folder with any static file server. For example:

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000/.

Parser tests use Node's built-in test runner:

```sh
node --test tests/trace.test.js
```

With the site running locally, open http://localhost:8000/tests/browser.html to run the dependency-free browser checks.

## License

MIT
