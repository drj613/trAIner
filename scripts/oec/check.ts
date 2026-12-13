import { readFileSync } from "node:fs";
import { checkOutput, outputFile, parseSource, sourceFile } from "./checks";

// CI uses the committed projection and the app's own generated catalogue.
checkOutput(readFileSync(outputFile), parseSource(readFileSync(sourceFile)));
