const message = document.getElementById("status");
const action = document.getElementById("action");
const forget = () => chrome.storage.session.remove("delivery");
document.getElementById("forget").onclick = async () => {
  await forget();
  action.hidden = true;
  message.textContent = "Address cleared.";
};

function fill(address, origin) {
  if (location.origin !== origin || !/\/checkouts?(\/|$)/i.test(location.pathname)) return 0;
  const words = address.name.trim().split(/\s+/);
  const fields = {
    country: address.country, name: address.name, "given-name": words[0], "family-name": words.slice(1).join(" "),
    "address-line1": address.line1, "address-line2": address.line2, "address-level2": address.city,
    "address-level1": address.state, "postal-code": address.postalCode,
  };
  const controls = [...document.querySelectorAll("input[autocomplete],select[autocomplete]")];
  const eligible = node => node.getClientRects().length && !node.disabled && !node.readOnly &&
    !node.closest?.('[hidden],[inert],[aria-hidden="true"]') && (!node.checkVisibility || node.checkVisibility({opacityProperty:true,visibilityProperty:true}));
  const countries = controls.filter(node => eligible(node) && /\bshipping\b.*\bcountry\b/i.test(node.autocomplete));
  if (countries.some(node => node.value && node.value.toUpperCase() !== address.country)) return -1;
  let count = 0;
  for (const [key, value] of Object.entries(fields)) {
    if (!value) continue;
    const nodes = [...document.querySelectorAll('input[autocomplete],select[autocomplete]')].filter(node => {
      const tokens = node.autocomplete.toLowerCase().split(/\s+/);
      return tokens.includes("shipping") && tokens.includes(key) && !tokens.includes("billing") &&
        eligible(node) && !node.value && !tokens.some(t => t.startsWith("cc-")) &&
        ["text","search","tel","select-one"].includes(node.type);
    });
    if (nodes.length !== 1) continue;
    const node = nodes[0];
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value")?.set;
    if (!setter) continue;
    if (node.type === "select-one" && ![...node.options].some(option => option.value === value && !option.disabled)) continue;
    setter.call(node, value);
    if (node.value !== value) continue;
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.dispatchEvent(new Event("change", { bubbles: true }));
    count++;
  }
  return count;
}

async function run() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = new URL(tab.url);
  const target = { tabId: tab.id };
  const admin = url.origin === "https://staging.streetdotcom.com" && url.pathname.startsWith("/admin/orders/");
  const { delivery } = await chrome.storage.session.get("delivery");
  if (delivery && delivery.expires <= Date.now()) await forget();
  const select = document.getElementById("brand");
  const list = document.getElementById("lines");
  const show = lines => list.replaceChildren(...lines.map(line => {
    const item = document.createElement("li");
    item.textContent = [line.quantity + " x " + line.title, line.variant].filter(Boolean).join(" / ");
    return item;
  }));
  if (admin) {
    const [page] = await chrome.scripting.executeScript({ target, func: href =>
      location.href === href && document.querySelector("[data-street-delivery]")?.dataset.streetDelivery, args:[tab.url] });
    if (!page.result) {
      message.textContent = "Open a paid test order with a queued brand and fulfilment access.";
      return;
    }
    const data = JSON.parse(page.result);
    const groups = new Map();
    for (const line of data.lines) {
      let source;
      try { source = new URL(line.url); } catch { continue; }
      if (source.protocol !== "https:" || source.port || source.username || source.password) continue;
      const key = line.brand + " / " + source.hostname;
      if (!groups.has(key)) groups.set(key, {origin:source.origin,lines:[]});
      groups.get(key).lines.push({title:line.title,variant:line.variant,quantity:line.quantity});
    }
    if (!groups.size) { message.textContent = "No eligible brand website for this order."; return; }
    for (const key of groups.keys()) select.add(new Option(key,key));
    select.hidden = false;
    select.onchange = () => show(groups.get(select.value).lines);
    select.onchange();
    message.textContent = "Order " + data.number + " / Select a brand";
    action.textContent = "Load shipping address";
    action.hidden = false;
    action.onclick = async () => {
      action.disabled = true;
      const {phone:unused, ...address} = data.address;
      const expires = Date.now() + 300000;
      await chrome.storage.session.set({delivery:{...groups.get(select.value),number:data.number,address,expires}});
      await chrome.alarms.create("expire-delivery",{when:expires});
      message.textContent = "Ready for five minutes. Open the selected brand's checkout and click Street again.";
      select.disabled = true;
    };
    return;
  }
  if (!delivery || delivery.expires <= Date.now() || delivery.origin !== url.origin ||
      !/\/checkouts?(\/|$)/i.test(url.pathname)) {
    message.textContent = "Open a Street staging order or the selected brand's checkout.";
    return;
  }
  show(delivery.lines);
  message.textContent = "Order " + delivery.number + " / " + url.hostname + " / " + delivery.address.country;
  action.textContent = "Fill empty shipping fields";
  action.hidden = false;
  action.onclick = async () => {
    action.hidden = true;
    try {
      const fresh = (await chrome.storage.session.get("delivery")).delivery;
      if (!fresh || fresh.expires <= Date.now() || fresh.expires !== delivery.expires || fresh.origin !== url.origin) throw Error();
      await forget();
      const [result] = await chrome.scripting.executeScript({target,func:fill,args:[fresh.address,url.origin]});
      message.textContent = result.result === -1 ? "Country differs. Check the shipping country manually." :
        "Filled " + result.result + " fields. Review shipping, items and total. No order submitted.";
    } catch { message.textContent = "Address expired or page changed. Check the order manually."; }
  };
}
run().catch(() => { message.textContent = "Open an eligible Street staging order first."; });
