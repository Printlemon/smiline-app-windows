// Central settings for the app. Change BASE_URL here if the dashboard moves.
// For testing against another server, start the app with the environment
// variable SMILINE_URL set (for example http://localhost:8080).

const BASE_URL = (process.env.SMILINE_URL || "https://smiline.me").replace(/\/+$/, "");
const baseHost = new URL(BASE_URL).hostname.replace(/^www\./, "");

module.exports = {
    BASE_URL,
    // index.php sends the lab to the dashboard, doctors to their portal and
    // anyone signed out to the sign-in page.
    START_URL: BASE_URL + "/",
    DASHBOARD_URL: BASE_URL + "/app.php",
    LOGOUT_URL: BASE_URL + "/logout.php",

    // Only these hosts open inside the app; everything else opens in the
    // normal browser (WhatsApp, Google Maps, email links...).
    ALLOWED_HOSTS: [baseHost, "www." + baseHost],

    // How often the app looks for a new version while it is running.
    UPDATE_CHECK_INTERVAL_MS: 4 * 60 * 60 * 1000,
    FIRST_UPDATE_CHECK_DELAY_MS: 15 * 1000,

    // How often the offline screen checks whether the server is back.
    RECONNECT_INTERVAL_MS: 5 * 1000,

    APP_ID: "me.smiline.lab"
};
