# S3 File Share (Express)

Diese Anwendung ermoeglicht das Hochladen und Teilen von Dateien beliebigen Typs (mehrere Dateien gleichzeitig) über S3.

## Features

- Multi-File-Upload nach S3
- Uebersicht aller hochgeladenen Dateien
- Download-Link pro Datei
- Persistenter Download-Zaehler (bleibt nach Neustart erhalten)

## Voraussetzungen

- Node.js 18+
- Zugang zu einem S3-kompatiblen Storage (WebLabor)

## Konfiguration

1. Datei `.env` aus `.env.example` erzeugen:

```bash
cp .env.example .env
```

2. Zugangsdaten und Bucket in `.env` eintragen.

## Starten

```bash
npm install
npm start
```

Danach im Browser oeffnen:

`http://localhost:3000`

## API-Endpunkte

- `POST /api/upload` (Form-Field: `files`, mehrfach moeglich)
- `GET /api/files`
- `GET /download?key=<object-key>` (zaehlt Download + redirect auf signierte S3-URL)
- `GET /api/health`

## Persistenz

Download-Zaehler wird lokal in `data/download-counts.json` gespeichert.
