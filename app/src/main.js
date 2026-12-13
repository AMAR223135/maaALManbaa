import { Capacitor, registerPlugin } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

const CycleAlarm = registerPlugin('CycleAlarm');
const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'alainSettingsV3';
const DEFAULTS = {
  start: '2026-11-19T05:37',
  days: 4,
  hours: 6,
  minutes: 30,
  notifyBefore: true,
};
const ALARM_BASE_ID = 730000;
const MAX_SCHEDULED_ALARMS = 60;
const REMINDER_LEAD_MS = 15 * 60 * 1000;
const isNative = Capacitor.isNativePlatform();
let settings = { ...DEFAULTS };

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && typeof saved === 'object') settings = { ...DEFAULTS, ...saved };
  } catch (error) {
    console.warn('تعذر قراءة الإعدادات المحفوظة', error);
  }
  $('start').value = settings.start;
  $('days').value = settings.days;
  $('hours').value = settings.hours;
  $('minutes').value = settings.minutes;
  $('notifyToggle').checked = Boolean(settings.notifyBefore);
}

function readForm() {
  return {
    start: $('start').value,
    days: Math.max(0, Number($('days').value) || 0),
    hours: Math.max(0, Number($('hours').value) || 0),
    minutes: Math.max(0, Number($('minutes').value) || 0),
    notifyBefore: $('notifyToggle').checked,
  };
}

function saveSettings() {
  settings = readForm();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

function durationMs(source = settings) {
  return (((Number(source.days) * 24) + Number(source.hours)) * 60 + Number(source.minutes)) * 60000;
}

function formatDate(date) {
  return new Intl.DateTimeFormat('ar-DZ', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(date);
}

function calculateNextCycle(source = settings, now = new Date()) {
  const start = new Date(source.start);
  const span = durationMs(source);
  if (!Number.isFinite(start.getTime()) || span <= 0) return null;
  const index = Math.floor((now.getTime() - start.getTime()) / span) + 1;
  const next = new Date(start.getTime() + index * span);
  return { start, span, index, next };
}

function updateClockAndCycle() {
  const now = new Date();
  $('now').textContent = formatDate(now);
  const nextCycle = calculateNextCycle(settings, now);
  if (!nextCycle) {
    $('nextTurn').textContent = '—';
    $('previousTurn').textContent = '—';
    $('cycleInfo').textContent = 'يرجى إدخال تاريخ بداية ومدة صحيحة';
    return;
  }

  // The immediately preceding turn is exactly one cycle before the next turn.
  const previousTurn = new Date(nextCycle.next.getTime() - nextCycle.span);
  $('nextTurn').textContent = formatDate(nextCycle.next);
  $('previousTurn').textContent = formatDate(previousTurn);

  const remainingMs = Math.max(0, nextCycle.next.getTime() - now.getTime());
  const remainingMinutes = Math.ceil(remainingMs / 60000);
  const remainingDays = Math.floor(remainingMinutes / 1440);
  const remainingHours = Math.floor((remainingMinutes % 1440) / 60);
  const remainingMins = remainingMinutes % 60;
  const remainingText = [
    remainingDays ? `${remainingDays} يوم` : '',
    remainingHours ? `${remainingHours} ساعة` : '',
    `${remainingMins} دقيقة`,
  ].filter(Boolean).join(' و ');
  $('cycleInfo').textContent = `الموعد القادم بعد: ${remainingText}`;
}

function setAlarmStatus(message) {
  $('notificationStatus').textContent = message;
}

async function cancelScheduledAlarms() {
  if (!isNative) return;
  await CycleAlarm.cancelAll();
}

async function scheduleReminders({ askForPermission = false } = {}) {
  if (!isNative) {
    setAlarmStatus('ستعمل خاصية المنبّه بعد تثبيت نسخة Android APK، ولا تعمل في معاينة المتصفح.');
    return;
  }

  if (!settings.notifyBefore) {
    try {
      await cancelScheduledAlarms();
      setAlarmStatus('المنبّه متوقف، وتم إلغاء المواعيد المجدولة.');
    } catch (error) {
      console.error('تعذر إلغاء المنبهات', error);
      setAlarmStatus('تعذر إلغاء المنبهات السابقة.');
    }
    return;
  }

  const nextCycle = calculateNextCycle();
  if (!nextCycle || nextCycle.span <= REMINDER_LEAD_MS) {
    setAlarmStatus('يجب أن تكون مدة الدورة أكثر من 15 دقيقة لتفعيل المنبّه قبلها.');
    return;
  }

  try {
    let notificationPermission = await LocalNotifications.checkPermissions();
    if (notificationPermission.display !== 'granted' && askForPermission) {
      notificationPermission = await LocalNotifications.requestPermissions();
    }
    if (notificationPermission.display !== 'granted') {
      setAlarmStatus('اسمح للتطبيق بإرسال الإشعارات أولاً، ثم اضغط زر تفعيل المنبّه.');
      return;
    }

    let access = await CycleAlarm.checkAccess();
    if (!access.exactAlarmGranted) {
      if (askForPermission) {
        await CycleAlarm.openExactAlarmSettings();
        setAlarmStatus('اسمح لعين المقطع بخيار «المنبهات والتذكيرات»، ثم ارجع واضغط تفعيل المنبّه مرة أخرى.');
      } else {
        setAlarmStatus('يلزم السماح بخيار «المنبهات والتذكيرات» من إعدادات Android حتى يعمل المنبّه في موعده.');
      }
      return;
    }

    const now = Date.now();
    const alarms = [];
    for (let i = 0; i < MAX_SCHEDULED_ALARMS; i += 1) {
      const cycleDate = new Date(nextCycle.next.getTime() + i * nextCycle.span);
      const alarmDate = new Date(cycleDate.getTime() - REMINDER_LEAD_MS);
      if (alarmDate.getTime() <= now) continue;
      alarms.push({
        id: ALARM_BASE_ID + i,
        at: alarmDate.getTime(),
        title: 'عين المقطع – عمر جلول',
        body: `بقي 15 دقيقة على موعد الدورة الجديدة (${formatDate(cycleDate)}).`,
      });
    }

    if (!alarms.length) {
      setAlarmStatus('لا يوجد موعد قادم يمكن جدولة منبّهه حالياً.');
      return;
    }

    const result = await CycleAlarm.schedule({ alarms, intervalMs: nextCycle.span });
    access = await CycleAlarm.checkAccess();
    const first = alarms[0];
    let message = `تمت جدولة ${result.scheduled || alarms.length} منبّهاً. أقرب منبّه: ${formatDate(new Date(first.at))}.`;
    if (!access.fullScreenGranted) {
      message += ' سيظهر تنبيه منبثق مع الصوت والأزرار، ولعرض شاشة المنبّه تلقائياً عند قفل الهاتف فعّل إذن «ملء الشاشة» من الزر أدناه.';
    } else {
      message += ' شاشة المنبّه ستظهر عند قفل الهاتف، ويمكن إيقاف الصوت أو تأجيله 5 دقائق.';
    }
    setAlarmStatus(message);
  } catch (error) {
    console.error('فشل إعداد المنبّه', error);
    setAlarmStatus('تعذر إعداد المنبّه. تحقق من أذونات Android ثم أعد المحاولة.');
  }
}

$('save').addEventListener('click', async () => {
  const form = readForm();
  if (!form.start || durationMs(form) <= 0) {
    $('status').textContent = 'تحقق من تاريخ البداية والمدة.';
    return;
  }
  saveSettings();
  $('status').textContent = 'تم حفظ الإعدادات.';
  updateClockAndCycle();
  await scheduleReminders({ askForPermission: true });
});

$('reset').addEventListener('click', async () => {
  settings = { ...DEFAULTS };
  $('start').value = settings.start;
  $('days').value = settings.days;
  $('hours').value = settings.hours;
  $('minutes').value = settings.minutes;
  $('notifyToggle').checked = settings.notifyBefore;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  $('status').textContent = 'تمت استعادة الإعدادات الأصلية.';
  updateClockAndCycle();
  await scheduleReminders({ askForPermission: true });
});

$('notifyToggle').addEventListener('change', async () => {
  saveSettings();
  await scheduleReminders({ askForPermission: $('notifyToggle').checked });
});

$('enableNotifications').addEventListener('click', async () => {
  $('notifyToggle').checked = true;
  saveSettings();
  await scheduleReminders({ askForPermission: true });
});

$('enableFullScreen').addEventListener('click', async () => {
  if (!isNative) {
    setAlarmStatus('هذا الإعداد متاح بعد تثبيت التطبيق على Android.');
    return;
  }
  try {
    const access = await CycleAlarm.checkAccess();
    if (access.fullScreenGranted) {
      setAlarmStatus('إذن شاشة المنبّه الكاملة مفعّل بالفعل.');
      return;
    }
    await CycleAlarm.openFullScreenSettings();
    setAlarmStatus('إذا ظهر خيار «السماح بإشعارات ملء الشاشة»، فعّله ثم ارجع إلى التطبيق.');
  } catch (error) {
    console.error('تعذر فتح إذن ملء الشاشة', error);
    setAlarmStatus('تعذر فتح إعداد ملء الشاشة في هذا الهاتف. سيبقى التنبيه الصوتي المنبثق متاحاً.');
  }
});

loadSettings();
updateClockAndCycle();
setInterval(updateClockAndCycle, 1000);
if (isNative) {
  scheduleReminders({ askForPermission: false });
} else {
  setAlarmStatus('تجربة المنبّه الصوتي وشاشة التنبيه متاحة بعد تثبيت تطبيق Android ومنح الصلاحيات المطلوبة.');
}
