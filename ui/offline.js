// "Try again" goes back to the page that could not load. The app also
// checks every few seconds and comes back by itself.
(function () {
    var target = new URLSearchParams(location.search).get("target") || "";
    function retry() {
        if (/^https?:\/\//i.test(target)) location.href = target;
    }
    document.getElementById("retry").addEventListener("click", function () {
        document.getElementById("status").textContent = "Trying…";
        retry();
    });
    window.addEventListener("online", function () { setTimeout(retry, 1000); });
})();
