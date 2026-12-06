import { parentPort, workerData } from "node:worker_threads";
import { scanTraceIndex } from "./trace-storage";

parentPort!.postMessage(scanTraceIndex(workerData as string));
