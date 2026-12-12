SIMPLY SITES - CODE PATCH לשרת קיים
==================================

החבילה אינה מעלה אימג' מלא. היא מעלה רק את קובצי הקוד שהשתנו ובונה על השרת
שכבה מקומית מעל localhost/simply-sites:current, ללא גישה לרשת בזמן הבנייה.

מה נשמר ללא שינוי
------------------
- Nginx, כתובות ופורטים
- קובצי ENV וסודות Origami
- assets, תמונות ונתוני מיקום
- הגדרת systemd הקיימת

מנגנוני בטיחות
--------------
- בדיקת SHA256 לכל קובץ Patch.
- התאמה מחייבת לגרסת הבסיס הרשומה בחבילה.
- רשימת קבצים סגורה; נתיבים יחסיים בלבד וללא symlinks.
- אימות הקבצים גם מתוך האימג' המקומי שנבנה.
- שמירת האימג' הקודם, health/ready ו-Rollback אוטומטי.
- ניקוי מוגבל ל-%TEMP%\simply-sites-code-patcher ול-~/.simply-sites-code-patcher/update.

הפעלה
-----
1. חלצו את החבילה לתיקיית Downloads.
2. לחצו פעמיים על APPLY-CODE-PATCH.cmd.
3. הזינו כתובת שרת, משתמש SSH ופורט.
4. הזינו סיסמת SSH או sudo רק כאשר OpenSSH מבקש אותה; היא אינה נשמרת.

חיוויים
-------
- PATCH OK — ה-Patch הופעל וכל הבדיקות עברו.
- PATCH ALREADY APPLIED — גרסת היעד כבר מותקנת ובריאה.
- ROLLBACK NOT REQUIRED — הכשל התרחש לפני הפעלת השכבה החדשה.
- ROLLBACK OK — האימג' הקודם הוחזר וחזר ל-health 200.
- ROLLBACK WARNING / FAILED — נדרש לבדוק את ההודעה הצמודה ואת systemctl status simply-sites.

הפסקת חשמל או SIGKILL אינן ניתנות לשחזור אוטומטי מובטח.
