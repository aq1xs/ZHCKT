const http = require("http");
const net = require("net");

const HOST = "127.0.0.1";
const HTTP_PORT = 9769;

const endpoints = [
    "/",
    "/api",
    "/status",

    "/companion/status",

    "/companion/lcu-client/status",
    "/companion/lcu-client",
    "/companion/lcu-client/state",
    "/companion/lcu-client/data",

    "/companion/farsight-proxy/status",
    "/companion/farsight-proxy",
    "/companion/farsight-proxy/state",
    "/companion/farsight-proxy/data",

    "/companion/gamesense/status",
    "/companion/gamesense",
    "/companion/gamesense/state",
    "/companion/gamesense/data",

    "/companion/game/status",
    "/companion/game",
    "/companion/game/state",
    "/companion/game/data",

    "/companion/snapshot",
    "/companion/snapshot/state",
    "/companion/snapshot/data",

    "/companion/scoreboard",
    "/companion/scoreboard/state",
    "/companion/scoreboard/data",

    "/companion/state",
    "/companion/data",

    "/game",
    "/game/state",
    "/game/status",
    "/game/data",

    "/snapshot",
    "/snapshot/state",
    "/snapshot/data",

    "/scoreboard",
    "/scoreboard/state",
    "/scoreboard/data",

    "/api/game",
    "/api/game/state",
    "/api/game/status",
    "/api/snapshot",
    "/api/scoreboard"
];

const possiblePorts = [
    9769,
    58869,
    58870,
    58871,
    58872,
    8080,
    3000,
    3001
];

function request(path) {
    return new Promise((resolve) => {
        const req = http.get(
            {
                hostname: HOST,
                port: HTTP_PORT,
                path,
                timeout: 1500,
                headers: {
                    "Accept": "application/json, text/plain, */*"
                }
            },
            (res) => {
                let body = "";

                res.on("data", chunk => {
                    body += chunk.toString();
                });

                res.on("end", () => {
                    resolve({
                        path,
                        status: res.statusCode,
                        headers: res.headers,
                        body
                    });
                });
            }
        );

        req.on("timeout", () => {
            req.destroy();
            resolve({
                path,
                status: "TIMEOUT",
                body: ""
            });
        });

        req.on("error", () => {
            resolve({
                path,
                status: "ERROR",
                body: ""
            });
        });
    });
}

function testPort(port) {
    return new Promise((resolve) => {
        const socket = new net.Socket();

        socket.setTimeout(500);

        socket.once("connect", () => {
            socket.destroy();

            resolve({
                port,
                open: true
            });
        });

        socket.once("timeout", () => {
            socket.destroy();

            resolve({
                port,
                open: false
            });
        });

        socket.once("error", () => {
            socket.destroy();

            resolve({
                port,
                open: false
            });
        });

        socket.connect(port, HOST);
    });
}

function inspectBody(body) {
    if (!body) return [];

    const lower = body.toLowerCase();

    const keywords = [
        "snapshot",
        "scoreboard",
        "game",
        "gamesense",
        "player",
        "players",
        "team",
        "teams",
        "champion",
        "objective",
        "dragon",
        "baron",
        "tower",
        "turret",
        "gold",
        "kills",
        "cs",
        "riftbroadcast"
    ];

    return keywords.filter(word => lower.includes(word));
}

async function main() {

    console.log("==========================================");
    console.log(" RiftBroadcast Companion Diagnostic");
    console.log("==========================================");
    console.log();

    console.log("Current state should be:");
    console.log("Game Reader: IN GAME");
    console.log();

    console.log("------------------------------------------");
    console.log("1. TESTING LOCAL PORTS");
    console.log("------------------------------------------");

    for (const port of possiblePorts) {
        const result = await testPort(port);

        if (result.open) {
            console.log(`OPEN: ${HOST}:${port}`);
        } else {
            console.log(`closed: ${port}`);
        }
    }

    console.log();
    console.log("------------------------------------------");
    console.log("2. TESTING HTTP ENDPOINTS");
    console.log("------------------------------------------");

    for (const endpoint of endpoints) {

        const result = await request(endpoint);

        if (result.status === 404) {
            continue;
        }

        console.log();
        console.log("==========================================");
        console.log(`${result.status} ${endpoint}`);
        console.log("==========================================");

        if (result.body) {

            console.log("Content-Type:",
                result.headers["content-type"] || "unknown"
            );

            console.log();
            console.log("BODY:");

            console.log(
                result.body.slice(0, 5000)
            );

            const matches = inspectBody(result.body);

            if (matches.length) {
                console.log();
                console.log("KEYWORDS FOUND:");

                console.log(matches.join(", "));
            }
        }
    }

    console.log();
    console.log("------------------------------------------");
    console.log("DIAGNOSTIC FINISHED");
    console.log("------------------------------------------");
}

main();