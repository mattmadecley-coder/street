# Street shipping helper

This prototype works on staging only. Use fictional test data. Loading a checkout can disclose an address to the merchant, even before submission.

1. Open Chrome Extensions, enable developer mode, and load this folder as an unpacked extension.
2. Open an eligible paid test order in the staging admin with fulfilment permissions and a queued brand. Click the extension and load the shipping address.
3. Within five minutes, open the brand’s HTTPS checkout on the same origin as its product link. Click the extension and choose Fill empty shipping fields.
4. Check each field manually. The helper skips ambiguous, hidden, prefilled and unmarked fields. It does not enter card details, click buttons or submit orders.

The helper uses browser session storage. It discards the address on use, on manual clear, or when reopened after expiry. Close Chrome to clear the session. No background or permanent site access is required.
