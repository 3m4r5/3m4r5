# JIB online banking helper

Makes Jordan Islamic Bank's online banking easier to use:

- **Simple CliQ payments:** two screens instead of the bank's four steps. Pick a contact or type a mobile number or alias, enter the amount, then type the code from the bank's SMS. The payment is sent as soon as you type the sixth digit.
- **Saved contacts:** each recipient is saved with the name the bank shows, and you're warned if that name changes.
- **CliQ button** in the top bar, before the calculator.
- **Paste allowed** in the login page's password field.

## how to install:

### as a userscript

1. add [a userscript manager](https://violentmonkey.github.io/) to your browser.
1. open [this link](https://raw.githubusercontent.com/3m4r5/3m4r5/main/scripts/jib_cliq/jib.user.js) and install the userscript.

Your userscript manager can update it from the same link.

### as an extension

1. download [the repository](https://github.com/3m4r5/3m4r5/archive/refs/heads/main.zip) and unzip it.
1. open your browser's extensions page (`chrome://extensions` in Chrome, Edge, Brave or Helium).
1. turn on **Developer mode**.
1. click **Load unpacked** and select the `scripts/jib_cliq` folder.

To update, replace the folder with a newer download and click the reload icon on the extension's card.

Install it one way only. With both, everything appears twice.

## userscript or extension?

They do the same things. The difference is the contact list:

- **extension:** one list shared by `islamicbank.com.jo` and `www.islamicbank.com.jo`.
- **userscript:** a separate list for each of those two addresses.

## before you use it

- **If you use an ad blocker** (such as uBlock Origin, which Helium includes), turn it off for `islamicbank.com.jo`. It blocks a script the bank uses to identify your device at login.
- **Open CliQ from the bank's menu or the CliQ button,** not by typing its address. The bank may end your session otherwise.
- **Check the name and amount before typing the code.** The sixth digit sends the money, and it can't be cancelled after that.
- **If a payment's result is unclear,** check CliQ transactions (كشف حركات كليك) before paying again. The helper never retries a payment by itself.
- **To use the bank's own page,** click **Bank's page** at the top of the form.

## privacy

Contacts are stored only in your browser. The helper sends nothing anywhere except to the bank's own pages. It never reads your password, and the code you type goes straight into the bank's form without being stored. The bank's pages can see your contacts, as they can see everything else on the page.
