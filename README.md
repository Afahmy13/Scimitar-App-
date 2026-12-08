# SCIMITAR Production Assistant
by Eng Ahmed Gomaa

## الفكرة
- الموبايل **مش بينزل ملف الداتا بيز** (37 MB).
- GitHub بيسحب الملف من Google Drive كل ساعة، ولو اتغير بيقسمه لملفات صغيرة (ملف لكل بير).
- الأبليكيشن بينزل **بيانات البير اللي بتطلبه بس** (~11 KB) + قائمة الآبار (~2 KB).

## الإعداد (مرة واحدة)
1. ملف الداتا بيز على Drive: Share → **Anyone with the link → Viewer** (اللينك في `js/config.js`).
2. ارفع كل محتوى الفولدر على GitHub (لازم فولدر `.github` و `tools` يترفعوا).
3. **Settings → Pages → Source: GitHub Actions**  ← مهم
4. **Actions → Update data & deploy → Run workflow** (أول مرة).
   بعد ~2 دقيقة اللينك يشتغل: `https://afahmy13.github.io/<repo>/`

## التحديث اليومي
على Drive: كليك يمين → File information → **Manage versions → Upload new version**
(متمسحش الملف وترفع جديد عشان اللينك ميتغيرش).
- GitHub هيلاحظ التحديث خلال ساعة لوحده.
- عايزه فورًا؟ Actions → Update data & deploy → **Run workflow**.

## ملاحظات
- GitHub بيوقف الـ schedule لو الـ repo مفيهوش أي نشاط 60 يوم – هيبعتلك إيميل، دوس Enable workflow.
- البيانات المنشورة على GitHub Pages متاحة لأي حد معاه اللينك.
