import { loadConfig } from "./config.mjs";
import { createOrigamiClient } from "./origami.mjs";
import { createAppServer } from "./app.mjs";

const config = loadConfig();
const origamiClient = createOrigamiClient(config);
const server = createAppServer({ config, origamiClient });

server.listen(config.port, "0.0.0.0", () => {
  console.log(JSON.stringify({
    level: "info",
    message: "binuy561 listening",
    port: config.port,
    nodeEnv: config.nodeEnv,
    origamiConfigured: Boolean(config.origamiUsername && config.origamiApiSecret)
  }));
});

const shutdown = (signal) => {
  console.log(JSON.stringify({ level: "info", message: "shutdown requested", signal }));
  server.close((error) => {
    if (error) {
      console.error(error);
      process.exitCode = 1;
    }
    process.exit();
  });
  setTimeout(() => process.exit(1), 10000).unref();
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
