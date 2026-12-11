var v = decodeURIComponent(location.hash.slice(1));
if (v) document.getElementById("version").textContent = "Version " + v;
