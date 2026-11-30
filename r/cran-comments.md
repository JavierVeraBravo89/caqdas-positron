## Submission

This is a new submission.

## R CMD check results

Fill in before submitting, from `R CMD check --as-cran` on the release
tarball and from win-builder (R-devel) and R-hub.

## Notes for CRAN

* The function documentation is written in Spanish (`Language: es`), the
  language of the intended users. Title and Description are in English.
* The package starts a local HTTP server (`qda_serve()`) only when called; it
  binds to 127.0.0.1 and requires a token of 16 or more characters.
* Optional dependencies (`pdftools`, `readxl`, `xml2`, `writexl`, `openxlsx`,
  `av`, Pandoc) are only used when present; functions that need them report
  which one is missing.
