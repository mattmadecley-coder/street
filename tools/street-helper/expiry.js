chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name !== "expire-delivery") return;
  const { delivery } = await chrome.storage.session.get("delivery");
  if (delivery && delivery.expires <= Date.now()) await chrome.storage.session.remove("delivery");
});
