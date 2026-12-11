# פריסת מרחב בינוי ב־DigitalOcean

## מצב נוכחי

המאגר מוכן לבנייה כ־Docker image. שמירה ב־GitHub אינה מפרסמת את האפליקציה משום שב־`.do/app.yaml` מוגדר `deploy_on_push: false`.

## אפשרות מומלצת: App Platform מה־GitHub

1. העלו את הענף המאושר ל־`orenl-cmyk/binuy561`.
2. ב־DigitalOcean בחרו **Create App** וחברו את מאגר GitHub.
3. בחרו בנייה באמצעות `Dockerfile` מהשורש או העלו את `.do/app.yaml`.
4. השאירו את פורט השירות `8080` ואת בדיקת החיות `/health`.
5. הגדירו כ־Encrypted/Secret וב־Run Time בלבד:

   - `ORIGAMI_USERNAME`
   - `ORIGAMI_API_SECRET`

6. אין צורך להגדיר CORS כאשר הממשק וה־API נמצאים באותו שירות.
7. בצעו Deploy רק לאחר סיבוב הסוד הישן ובדיקת `/ready`.

ערכי ברירת המחדל פונים ישירות ל־Origami:

```text
ORIGAMI_ENTITY_API_URL=https://binuyp.origami.ms/entities/api/instance_data/format/json
ORIGAMI_FILE_API_URL=https://binuyp.origami.ms/entities/api/file
ORIGAMI_SITES_ENTITY=e_81
```

## בדיקות לאחר פריסה

```text
GET /health                 -> 200
GET /ready                  -> 200 לאחר הגדרת הסודות
GET /api/sites              -> {"sites":[...]}
GET /siteP?siteId=<id>      -> ממשק HTML, לא Payload
```

לאחר מכן בדקו אתר אמיתי, ניווט למבנים וטעינת תמונה דרך `/assets/file/:id`.

## אפשרות חלופית: Droplet עם Docker Compose

1. התקינו Docker ו־Docker Compose ב־Droplet.
2. שיבטו את המאגר.
3. העתיקו `.env.example` ל־`.env` והגדירו סודות.
4. הפעילו `docker compose up -d --build`.
5. השירות נקשר ל־`127.0.0.1:8080` בלבד. הגדירו `SITE_HOST` ו־`SITE_ACCESS_TOKEN`; שירות Caddy המצורף מספק HTTPS, והשרת מאשר כניסה דרך קישור פרטי על פורטים `80` ו־`443`.
6. פתחו ב־Cloud Firewall רק את HTTP/80 ו־HTTPS/443 לציבור. אין לפתוח את פורט `8080`.
7. הריצו פעם אחת `docker compose --profile tools run --rm assets-sync`. הקבצים יישמרו ב־`local-assets/` ויישארו זמינים בין בניות ואתחולים ללא קריאות נוספות ל־Origami.

## פרסום ציבורי והטמעה ב־iframe

לכניסה ישירה ללא קישור פרטי ולהטמעה מכל אתר הגדירו ב־`.env`:

```text
ALLOW_ANONYMOUS_ACCESS=true
FRAME_ANCESTORS=*
```

לאחר השינוי בנו והפעילו מחדש את השירות. אין צורך לפתוח את פורט 8080;
הגישה הציבורית נשארת דרך HTTPS בפורט 443. אם ידועים מראש האתרים המארחים,
עדיף להחליף את `*` ברשימת כתובות HTTPS המופרדות ברווחים.

## Rollback

App Platform שומר גרסאות קודמות ויכול לחזור ל־deployment קודם. ב־Droplet תייגו את ה־image או את commit ה־Git לפני שדרוג והחזירו אותו במקרה הצורך.
