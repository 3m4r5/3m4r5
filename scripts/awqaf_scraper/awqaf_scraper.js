// run in the console at https://www.awqaf.gov.jo/ar/Pages/PrayerTime
(async () => {
  const rows = ['"date","dawn","sunrise","duhr","asr","sunset","isha"'];
  while (true) {
    rows.push(
      ...$('#MainContent_gvWebparts tr[style="background-color:#FFFFFF;"]')
        .map((_, tr) => {
          const cells = $(tr)
            .find("td")
            .map((i, td) => {
              let value = $(td).text().trim();
              if (i >= 4 && i <= 6) {
                const [hours, minutes] = value.split(":", 2);
                value = `${String(Number(hours) + 12)}:${minutes}`;
              }
              return `"${value.replace(/"/g, '""')}"`;
            })
            .get();
          return cells.join(",");
        })
        .get(),
    );
    const next = document.querySelector(
      ".pagerGV > td > table > tbody > tr > td:has(span) + td > a",
    );
    if (!next) break;
    const tableContent = () =>
      document.querySelector("#MainContent_gvWebparts")?.innerHTML;
    const html = tableContent();
    next.click();
    await new Promise((resolve) => {
      const timer = setInterval(() => {
        if (tableContent() !== html) {
          clearInterval(timer);
          resolve();
        }
      }, 200);
    });
  }
  Object.assign(document.body.appendChild(document.createElement("a")), {
    href: URL.createObjectURL(
      new Blob([rows.join("\n")], { type: "text/csv" }),
    ),
    download: "table.csv",
  }).click();
})();
