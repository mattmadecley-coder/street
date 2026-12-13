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
    name: address.name, "given-name": words[0], "family-name": words.slice(1).join(" "),
    "address-line1": address.line1, "address-line2": address.line2, "address-level2": address.city,
    "address-level1": address.state, "postal-code": address.postalCode, country: address.country,
  };
  let count = 0;
  for (const [key, value] of Object.entries(fields)) {
    if (!value) continue;
    const nodes = [...document.querySelectorAll('input[autocomplete],select[autocomplete]')].filter(node => {
      const tokens = node.autocomplete.toLowerCase().split(/\s+/);
      return tokens.includes("shipping") && tokens.includes(key) && !tokens.includes("billing") &&
        node.getClientRects().length && !node.disabled && !node.readOnly && !node.value &&
        ["text","search","tel","select-one"].includes(node.type);
    });
    if (nodes.length !== 1) continue;
    const node = nodes[0];
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value")?.set;
    if (!setter) continue;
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
  if (admin) {
    message.textContent = "Use an eligible paid test order with a queued brand.";
    action.textContent = "Load test shipping address";
  } else if (delivery && delivery.expires > Date.now() && delivery.origins.includes(url.origin) && /\/checkouts?(\/|$)/i.test(url.pathname)) {
    message.textContent = "Order " + delivery.number + " · " + url.hostname;
    action.textContent = "Fill empty shipping fields";
  } else {
    message.textContent = "Open a Street staging order or a matching brand checkout.";
    return;
  }
  action.hidden = false;
  action.onclick = async () => {
    action.hidden = true;
    try {
      if (admin) {
        await forget();
        const [result] = await chrome.scripting.executeScript({ target, func: () =>
          location.origin === "https://staging.streetdotcom.com" && document.querySelector("[data-street-delivery]")?.dataset.streetDelivery });
        const data = JSON.parse(result.result);
        const origins = data.sources.map(src => new URL(src)).filter(x => x.protocol === "https:").map(x => x.origin);
        if (!origins.length) throw Error();
        await chrome.storage.session.set({delivery:{number:data.number,address:data.address,origins,expires:Date.now()+300000}});
        message.textContent = "Ready for five minutes on " + [...new Set(origins)].join(", ");
      } else {
        const fresh = (await chrome.storage.session.get("delivery")).delivery;
        if (!fresh || fresh.expires <= Date.now() || fresh.expires !== delivery.expires) throw Error();
        await forget();
        const [result] = await chrome.scripting.executeScript({target,func:fill,args:[fresh.address,url.origin]});
        message.textContent = "Filled " + result.result + " fields. Review each field before continuing.";
      }
    } catch { message.textContent = "No eligible address or checkout. Review the page manually."; }
  };
}
run().catch(() => { message.textContent = "Open a Street staging order first."; });
