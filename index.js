import fs from "fs";
import path from "path";
import readline from "readline";
import { exec } from "child_process";
import dotenv from "dotenv";

dotenv.config();

const API_KEY = process.env.OPENROUTER_API_KEY;
const MODEL = process.env.OPENROUTER_MODEL || "openai/gpt-4.1-mini";

if (!API_KEY) {
    console.error("OPENROUTER_API_KEY is missing.");
    process.exit(1);
}

const BASE_DIR = process.cwd();

const COMMAND_WHITELIST = [
    "npm install",
    "npm test",
    "node index.js",
    "ls",
    "dir"
];

function isSafePath(relativePath) {
    const resolved = path.resolve(BASE_DIR, relativePath);
    return resolved.startsWith(BASE_DIR);
}

const tools = {
    readFile({ relativePath }) {
        if (!isSafePath(relativePath))
            return "Access denied.";

        try {
            return fs.readFileSync(
                path.resolve(BASE_DIR, relativePath),
                "utf8"
            );
        } catch (err) {
            return `Read error: ${err.message}`;
        }
    },

    writeFile({ relativePath, content }) {
        if (!isSafePath(relativePath))
            return "Access denied.";

        try {
            const file = path.resolve(BASE_DIR, relativePath);

            fs.mkdirSync(path.dirname(file), {
                recursive: true
            });

            fs.writeFileSync(file, content);

            return "OK";
        } catch (err) {
            return `Write error: ${err.message}`;
        }
    },

    runCommand({ command }) {

        const allowed = COMMAND_WHITELIST.some(c =>
            command === c ||
            command.startsWith(c + " ")
        );

        if (!allowed)
            return "Command rejected.";

        return new Promise(resolve => {

            exec(
                command,
                {
                    cwd: BASE_DIR,
                    timeout: 60000
                },
                (err, stdout, stderr) => {

                    if (err) {
                        resolve(stderr || err.message);
                        return;
                    }

                    resolve(stdout || stderr || "(no output)");
                }
            );

        });

    }
};

const toolDeclarations = [

    {
        type: "function",
        function: {
            name: "readFile",
            description: "Read a file",

            parameters: {
                type: "object",
                properties: {

                    relativePath: {
                        type: "string"
                    }

                },
                required: ["relativePath"]
            }

        }
    },

    {
        type: "function",
        function: {
            name: "writeFile",
            description: "Write a file",

            parameters: {

                type: "object",

                properties: {

                    relativePath: {
                        type: "string"
                    },

                    content: {
                        type: "string"
                    }

                },

                required: [
                    "relativePath",
                    "content"
                ]

            }

        }
    },

    {
        type: "function",
        function: {

            name: "runCommand",

            description: "Run terminal command",

            parameters: {

                type: "object",

                properties: {

                    command: {
                        type: "string"
                    }

                },

                required: [
                    "command"
                ]

            }

        }
    }

];

const messages = [

    {
        role: "system",

        content:
`You are a coding agent.

Workspace:

${BASE_DIR}

You may use tools to inspect, edit and execute code.
Keep working until the user's request is completely finished.`
    }

];

async function callOpenRouter() {

    const response = await fetch(
        "https://openrouter.ai/api/v1/chat/completions",
        {

            method: "POST",

            headers: {

                Authorization: `Bearer ${API_KEY}`,

                "Content-Type": "application/json",

                "HTTP-Referer": "http://localhost",

                "X-Title": "Mini Coding Agent"

            },

            body: JSON.stringify({

                model: MODEL,

                messages,

                tools: toolDeclarations,

                tool_choice: "auto"

            })

        }
    );

    if (!response.ok) {

        console.error(await response.text());

        return null;

    }

    const json = await response.json();

    return json.choices[0].message;

}
async function executeToolCall(call) {

    const name = call.function.name;

    let args = {};

    try {
        args = JSON.parse(call.function.arguments || "{}");
    } catch (err) {
        return `Invalid JSON: ${err.message}`;
    }

    const tool = tools[name];

    if (!tool)
        return `Unknown tool: ${name}`;

    console.log(`\n🔧 ${name}`);
    console.log(args);

    try {

        const result = await tool(args);

        console.log("\n📄 Tool Result:");
        console.log(result);

        return String(result);

    } catch (err) {

        return String(err);

    }

}

async function agentLoop(userPrompt) {

    if (userPrompt) {

        messages.push({
            role: "user",
            content: userPrompt
        });

    }

    while (true) {

        const message = await callOpenRouter();

        if (!message)
            return;

        messages.push(message);

        if (!message.tool_calls) {

            console.log("\n🤖");
            console.log(message.content);

            break;

        }

        for (const call of message.tool_calls) {

            const result = await executeToolCall(call);

            messages.push({

                role: "tool",

                tool_call_id: call.id,

                content: result

            });

        }

        // 履歴が長くなりすぎるのを防ぐ
        if (messages.length > 40) {

            messages.splice(1, messages.length - 30);

        }

    }

}
const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

console.log("⚡ Mini Coding Agent");
console.log("Type 'exit' to quit.\n");

function prompt() {

    rl.question("You > ", async (input) => {

        const text = input.trim();

        if (!text)
            return prompt();

        if (text.toLowerCase() === "exit") {

            rl.close();

            return;

        }

        try {

            await agentLoop(text);

        } catch (err) {

            console.error(err);

        }

        prompt();

    });

}

rl.on("close", () => {

    console.log("\nBye!");

    process.exit(0);

});

prompt();
