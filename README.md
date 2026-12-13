# Leo tracker (app code)

The web app behind Leo's feeding and sleep tracker. This repo holds only the site's
code: no data and no email addresses. Data lives in Firebase and only people on the
private access list can read or write it. Until the Firebase settings are added to
`js/config.js`, the site runs in demo mode with sample data stored in the browser.
