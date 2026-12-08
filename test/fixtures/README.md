# Test fixtures

- `hugo-field-notes.zip`: the synthetic Hugo site from importer-hugo's own executable case (`field-notes.zip` in https://github.com/haxtheweb/haxcms-plugins/blob/main/core-plugins/importer-hugo/tests/cases/hugo.yaml, Apache-2.0). The parity scenario (`test/scenario.cjs`) imports it through `site/import/hugo` in both runtimes (haxtheweb/issues#3364). Its images are placeholder bytes, so core refuses them as files and both runtimes report it the same way.
