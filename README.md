# KisanGrid Flask demo

This folder is a standalone copy of the KisanGrid Flask UI. It includes the Overview, Crop Recommendations, Yield Prediction, Weather, Statistics, and account pages. Flask serves the templates, static assets, and same-origin JSON routes. Both prediction models and all five CSVs are included. Rainfall scenarios, weather, and statistics use the bundled data. Flask creates a new SQLite database for accounts, sessions, and recommendation history.

## Run locally

With Python 3.12.13 and your virtual environment activated, run these commands from this folder.

```sh
python -m pip install -r requirements.txt
python app.py
```

Open [the app on port 5000](http://127.0.0.1:5000). The health route at `/health` checks both models and the SQLite connection. Gunicorn runs on Linux and is skipped by the dependency manifest on Windows. The Flask development server runs on either platform. Use `.env.example` as a reference for optional local settings.

## Deploy on Render

Publish the contents of this folder at the root of the Flask demo repository. Deploy `app.py` as `app:app`. Render can use the included `render.yaml` as a Blueprint, or you can configure a Python Web Service manually with these settings. [Render Flask setup](https://render.com/docs/deploy-flask)

| Setting | Value |
| --- | --- |
| Runtime | Python 3 (`3.12.13` from `.python-version`) |
| Build command | `pip install -r requirements.txt` |
| Start command | `gunicorn --bind 0.0.0.0:$PORT --workers 1 --threads 2 --timeout 120 app:app` |
| Health check path | `/health` |

Set `KISANMITRA_ENV=production`, `AUTH_COOKIE_SECURE=true`, and `SESSION_COOKIE_SECURE=true`. Set `SECRET_KEY` once to a stable random value in the Render dashboard. The Blueprint generates it. For a manual setup, generate a value with `python -c "import secrets; print(secrets.token_hex(32))"` and keep it out of Git. `OMP_NUM_THREADS=2` limits native inference threads. Render supplies `PORT`.

The Blueprint selects a Free service with SQLite at `/tmp/kisangrid.db` for a temporary demo. Render clears this database on spin-down, restart, or redeploy, including accounts and saved recommendations. A request to an idle service can take about a minute while it starts. For durable account data, choose a paid single-instance web service, attach a persistent disk at `/var/data`, and set `KISANMITRA_DB=/var/data/kisangrid.db`. If using the Blueprint, update the plan, disk, and database path together. PostgreSQL, Supabase, `DATABASE_URL`, and API keys are unnecessary for this Flask app. [Render Free limits](https://render.com/docs/free#free-web-services) · [Render persistent disks](https://render.com/docs/disks)

The Linux LightGBM wheel uses the OpenMP runtime `libgomp.so.1`. If using a custom Debian-based container, install `libgomp1`. After deployment, check that `/health` reports both models loaded and SQLite connected before demonstrating predictions.
