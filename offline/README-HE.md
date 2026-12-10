# Simply Sites — התקנה אופליין על Linux עם Podman

החבילה מיועדת לרשת מאובטחת ללא גישה ל־GitHub או ל־Docker Hub. ה־image, כל 42 נכסי הממשק ותמונת האתר שנמצאה בזמן האריזה נמצאים בחבילה; בזמן ההתקנה לא מתבצעת הורדה מהאינטרנט.

## דרישות

- מחשב Windows עם `ssh.exe` ו־`scp.exe` (OpenSSH Client המובנה ב־Windows).
- שרת Linux מסוג x86_64/amd64 עם Podman,‏ systemd,‏ curl,‏ tar,‏ gzip ו־sha256sum.
- משתמש SSH שהוא root או משתמש שמורשה להריץ `sudo`.
- כתובת ה־API של Origami מתוך הרשת האדומה, שם משתמש וסוד API.

## התקנה או עדכון

1. חלצו את קובץ ה־ZIP לתיקייה מקומית. אין להפעיל מתוך חלון התצוגה של ZIP.
2. לחצו פעמיים על `INSTALL.cmd`.
3. הזינו כתובת שרת, משתמש SSH ופורט. לאחר ההתחברות המתקין יבקש את כתובות Origami ואת הסודות; הסוד מוסתר ואינו נשמר ב־Windows.
4. בהתקנה בתוך הרשת המאובטחת השאירו `Y` בשאלה `Allow direct URL access` כדי לאפשר כניסה רגילה מה־URL ללא סיסמה.
5. הצלחה מזוהה רק כאשר מופיע:

   ```text
   INSTALLATION OK
   Service: active
   Health: 200
   Ready: 200
   Origami sites: valid
   ```

בהעלאת גרסה חדשה מפעילים שוב את אותו `INSTALL.cmd`. לחיצה על Enter בשדות הקיימים משמרת אותם, לרבות סוד Origami.

## היכן מוגדרות הכתובות

- `/etc/simply-sites/simply-sites.env` — `ORIGAMI_ENTITY_API_URL`,‏ `ORIGAMI_FILE_API_URL`, הישות `e_81` והסודות. הרשאות הקובץ הן `600`.
- `/etc/simply-sites/service.conf` — פורט ההאזנה ו־`SERVICE_URL` שמוצג למפעיל.
- `/var/lib/simply-sites/assets` — נכסים מקומיים בלבד.
- `/var/lib/simply-sites/data` — מיקומי המבנים שנשמרו; התיקייה נשמרת בין עדכונים.

מומלץ לשנות הגדרות באמצעות הרצה חוזרת של `INSTALL.cmd`, ולא לערוך סודות ידנית.

## פקודות CMD ידניות (רק אם לא משתמשים בדאבל־קליק)

החליפו את `SERVER` ואת `USER`:

```cmd
scp -P 22 payload.tar USER@SERVER:/tmp/simply-sites-payload.tar
ssh -p 22 -t USER@SERVER "mkdir -p /tmp/simply-sites-install && tar -xf /tmp/simply-sites-payload.tar -C /tmp/simply-sites-install && sudo bash /tmp/simply-sites-install/install.sh /tmp/simply-sites-install"
```

החיווי התקין הוא `INSTALLATION OK`; אין צורך בבדיקות נוספות אחרי חמש בדיקות ההתקנה המובנות.

## בדיקה ממוקדת במקרה תקלה

```cmd
ssh -p 22 USER@SERVER "sudo systemctl status simply-sites --no-pager"
ssh -p 22 USER@SERVER "sudo journalctl -u simply-sites -n 80 --no-pager"
```

## חזרה לגרסה הקודמת

המתקין שומר image קודם אחד בלבד. להרצת rollback:

```cmd
ssh -p 22 -t USER@SERVER "sudo simply-sites-rollback"
```

החיווי התקין הוא `ROLLBACK OK`.

## ניקוי מקום

בסיום עדכון המתקין מסיר רק images ישנים עם התווית `com.simplyapp.product=binuy561`. הוא אינו מפעיל `podman system prune`, אינו מוחק images של מערכות אחרות ואינו מוחק את הנתונים או הנכסים הפעילים.
