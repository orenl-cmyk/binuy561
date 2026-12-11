# מרחב בינוי 561 — אפליקציה עצמאית

אפליקציית Docker אחת שמגישה את הממשק ואת ה־API מאותו דומיין ומתקשרת ישירות עם Origami. אין תלות ב־Node-RED, אין שכפול קוד תצוגה ואין צורך ב־CORS בין GitHub Pages ל־Origami.

## ארכיטקטורה

- `index.html`,‏ `app.js`,‏ `app.css` — כרטיס האתר והמסכים הראשיים.
- `structure.html`,‏ `structure.js`,‏ `structure.css` — מבנים, קומות, חדרים ואינוונטר.
- `server/` — שרת Node.js מאובטח, Cache, אימות קלט, קריאות ישירות ל־Origami ו־12 טרנספורמציות JSONata.
- `Dockerfile` — Container יחיד ולא־root המתאים ל־DigitalOcean App Platform או Droplet.
- `.do/app.yaml` — מפרט DigitalOcean מוכן, ללא פרסום אוטומטי.

הדפדפן פונה לנתיבים יחסיים באותו Origin. הסודות קיימים רק בסביבת ה־Container.

## חוזה API

- `GET /api/sites`
- `GET /api/sites/:siteId/image` — תמונת האתר הדינמית מרשומת האתר, ללא חשיפת סודות Origami
- `POST /sites/getMore`
- `GET /assets`
- `GET /assets/file/:id`
- `GET /health` — בדיקת חיות שאינה דורשת סודות
- `GET /ready` — מחזירה `503` עד להגדרת סודות Origami

הדפדפן שולח ל־`POST /sites/getMore` רק:

```json
{
  "source": "buildings",
  "siteId": "24-character-id",
  "skip": 0,
  "count": 500
}
```

השרת מחזיק allowlist של 12 מקורות. לא ניתן להעביר מהדפדפן שם ישות, פילטר שרירותי או סוד.

## Assets מקומיים

קובצי המיתוג, האייקונים ואיורי המבנים נשמרים ב־`local-assets/` ומוגשים מהדיסק המקומי. תמונות האתרים אינן מסונכרנות לתיקייה זו: הן נקראות בזמן אמת לפי הקובץ המקושר בכל רשומת אתר, דרך Proxy מאומת באותו Origin. כך החלפת תמונה ברשומה אינה דורשת בנייה או סנכרון Assets. סנכרון הנכסים היציבים מתבצע באמצעות `docker compose --profile tools run --rm assets-sync`.

## הפעלה מקומית עם Node.js

```powershell
npm ci
$env:ORIGAMI_USERNAME="..."
$env:ORIGAMI_API_SECRET="..."
npm start
```

בהפעלה ישירה עם Node.js המשתנים נקראים מסביבת ה־Shell. קובץ `.env` מיועד ל־Docker Compose ואינו נטען אוטומטית.

פתחו `http://localhost:8080`. פתיחה באמצעות `file://` אינה נתמכת.

## הפעלה עם Docker

```powershell
Copy-Item .env.example .env
# ערכו את .env; הקובץ מוחרג מ-Git
docker compose up --build
```

Docker Compose מפרסם את השירות רק על `127.0.0.1:8080`. לצורך בדיקה התחברו דרך SSH tunnel; אין לפתוח את פורט 8080 ישירות לאינטרנט.

להפעלה בכתובת HTTPS הגדירו ב־`.env` את `SITE_HOST` ואת `SITE_ACCESS_TOKEN`. שירות Caddy מפרסם רק את פורטים `80` ו־`443` ומנפיק תעודת TLS אוטומטית. כניסה ראשונה דרך `https://HOST/?access=TOKEN` יוצרת עוגייה מאובטחת ומסירה את המפתח משורת הכתובת; אין חלון שם משתמש וסיסמה.

בדיקות:

```powershell
npm run check
npm test
```

## פריסה

הוראות מלאות נמצאות ב־`DEPLOYMENT.md`. הפריסה אינה אוטומטית: `deploy_on_push` מוגדר `false`, ולכן שמירת הקוד ב־GitHub אינה מפרסמת אותו לייצור.

## אבטחה

- יש לסובב את סוד Origami שהיה חשוף בעבר ולהשתמש רק בסוד חדש.
- אין לשמור `.env`, סודות או exports של Flow ב־Git.
- ה־Container רץ כמשתמש `node`, במצב read-only ב־Docker Compose ועם מגבלות גודל וזמן לקריאות upstream.
- תגובות שגיאה אינן מחזירות סודות או גוף שגיאה גולמי מ־Origami.
