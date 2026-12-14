# My public homepage

Hosted at https://christof-schramm.net

Plain static HTML and CSS in `site/`, no build step. Every push to `master`
mirrors `site/` to the web host (see `.github/workflows/deploy.yml`).

To preview locally:

```sh
python3 -m http.server --directory site 8000
```
