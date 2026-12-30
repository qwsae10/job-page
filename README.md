# Job page

A small phone page for a weekly job list, an application tracker and CV edits. Plain HTML, CSS and JavaScript, no build step.

- `index.html`, `app.js`, `style.css`: the page
- `questions.js`: the setup interview
- `files.js`: reads PDF and Word files on the phone, makes Word files
- `demo.js`: a made-up person, shown at `?demo`
- `db/schema.sql`: the database

Each person opens the page with a private link. The page can only call the `jp_*` database functions, which check that link and return that person's rows. No names, CVs or links belong in this repository.

`vendor/` holds unmodified copies of [PDF.js](https://github.com/mozilla/pdf.js) (Apache 2.0) and [mammoth.js](https://github.com/mwilliamson/mammoth.js) (BSD 2-Clause), with their licenses.
