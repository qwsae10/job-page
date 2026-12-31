# Job page

A small phone page for a weekly job list, an application tracker and CV edits. Plain HTML, CSS and JavaScript, no build step.

- `index.html`, `app.js`, `style.css`: the page
- `questions.js`: the setup interview
- `files.js`: reads PDF and Word files on the phone, makes Word files
- `demo.js`: a made-up person, shown at `?demo`
- `db/schema.sql`: the database

Everyone opens the same page and types their own password, which picks whose page opens. The phone turns the password into a long key, and the page can only call the `jp_*` database functions, which check that key and return that person's rows. No names, CVs or passwords belong in this repository.

`vendor/` holds an unmodified copy of [PDF.js](https://github.com/mozilla/pdf.js) (Apache 2.0), with its license.
