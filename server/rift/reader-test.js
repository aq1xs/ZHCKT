const net = require("net");

const PIPE = "\\\\.\\pipe\\riftbroadcast-scanner";

console.log("==========================================");
console.log(" RiftBroadcast Gamesense Reader Test");
console.log("==========================================");
console.log();
console.log("Pipe:");
console.log(PIPE);
console.log();
console.log("Waiting for RiftBroadcast Gamesense...");
console.log("Зайди в spectator.");
console.log();

let messageBuffer = Buffer.alloc(0);
let messageCount = 0;

const client = net.createConnection(PIPE);

client.on("connect", () => {
    console.log("==========================================");
    console.log(" PIPE CONNECTED!");
    console.log("==========================================");
    console.log();
    console.log("Reader is connected.");
    console.log("Waiting for snapshots...");
    console.log();
});

client.on("data", (data) => {
    messageCount++;

    console.log("\n");
    console.log("==========================================");
    console.log(` DATA CHUNK #${messageCount}`);
    console.log(` Bytes: ${data.length}`);
    console.log("==========================================");

    // Показываем HEX для определения протокола
    console.log("\nHEX:");
    console.log(
        data.toString("hex").slice(0, 1000)
    );

    // Пытаемся найти обычный UTF-8/JSON
    const text = data.toString("utf8");

    console.log("\nTEXT:");
    console.log(text.slice(0, 10000));

    // Попытка найти JSON внутри полученного блока
    tryParseJson(text);

    console.log("\n==========================================");
});

client.on("error", (err) => {
    console.error("\nPIPE ERROR:");
    console.error(err.message);

    if (err.code === "ENOENT") {
        console.error(
            "\nNamed pipe пока не существует."
        );

        console.error(
            "Убедись, что RiftBroadcast Companion запущен"
        );

        console.error(
            "и Game Reader включен."
        );
    }
});

client.on("close", () => {
    console.log("\nPipe connection closed.");
    console.log("Trying again in 2 seconds...");

    setTimeout(() => {
        process.exit(0);
    }, 2000);
});

function tryParseJson(text) {
    const trimmed = text.trim();

    if (!trimmed) {
        return;
    }

    try {
        const json = JSON.parse(trimmed);

        console.log("\n******** JSON DETECTED ********");

        console.dir(json, {
            depth: null,
            colors: true
        });

        console.log("*******************************");

        return;
    } catch {}

    // Иногда JSON может находиться внутри дополнительного
    // протокола/разделителей.
    const firstBrace = text.indexOf("{");
    const lastBrace = text.lastIndexOf("}");

    if (
        firstBrace !== -1 &&
        lastBrace !== -1 &&
        lastBrace > firstBrace
    ) {
        const possibleJson = text.slice(
            firstBrace,
            lastBrace + 1
        );

        try {
            const json = JSON.parse(possibleJson);

            console.log("\n******** EMBEDDED JSON DETECTED ********");

            console.dir(json, {
                depth: null,
                colors: true
            });

            console.log("****************************************");
        } catch {}
    }
}