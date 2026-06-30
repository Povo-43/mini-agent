import fs from 'fs';
import path from 'path';
import { exec } from 'child_process';
import readline from 'readline';
import dotenv from 'dotenv';

dotenv.config();

const API_KEY = process.env.OPENROUTER_API_KEY;
const MODEL = process.env.OPENROUTERMODEL; // 必要に応じて変更してください
const BASE_DIR = process.cwd();

// コマンドのホワイトリスト
const COMMAND_WHITELIST = ['npm install', 'npm test', 'node index.js', 'ls', 'dir', 'cd'];

// パスがベースディレクトリ内にあるかチェック（ディレクトリトラバーサル対策）
function isSafePath(targetPath) {
    const resolvedPath = path.resolve(BASE_DIR, targetPath);
    return resolvedPath.startsWith(BASE_DIR);
}

// --- ツールの定義 ---
const tools = {
    readFile: ({ relativePath }) => {
        if (!isSafePath(relativePath)) return 'Error: Access denied. Out of workspace.';
        try {
            return fs.readFileSync(path.resolve(BASE_DIR, relativePath), 'utf-8');
        } catch (e) {
            return `Error reading file: ${e.message}`;
        }
    },
    writeFile: ({ relativePath, content }) => {
        if (!isSafePath(relativePath)) return 'Error: Access denied. Out of workspace.';
        try {
            const fullPath = path.resolve(BASE_DIR, relativePath);
            fs.mkdirSync(path.dirname(fullPath), { recursive: true });
            fs.writeFileSync(fullPath, content, 'utf-8');
            return `File written successfully to ${relativePath}`;
        } catch (e) {
            return `Error writing file: ${e.message}`;
        }
    },
    runCommand: ({ command }) => {
        const isAllowed = COMMAND_WHITELIST.some(allowed => command === allowed || command.startsWith(allowed + ' '));
        if (!isAllowed) {
            return `Error: Command "${command}" is not in the whitelist. Allowed: ${COMMAND_WHITELIST.join(', ')}`;
        }
        return new Promise((resolve) => {
            exec(command, { cwd: BASE_DIR }, (error, stdout, stderr) => {
                if (error) resolve(`Error: ${error.message}\nStderr: ${stderr}`);
                resolve(stdout || stderr || 'Command executed with no output.');
            });
        });
    }
};

// LLMへのツール定義宣言
const toolDeclarations = [
    {
        name: 'readFile',
        description: 'Read the contents of a file within the workspace.',
        parameters: {
            type: 'object',
            properties: { relativePath: { type: 'string', description: 'e.g., "src/main.js"' } },
            required: ['relativePath']
        }
    },
    {
        name: 'writeFile',
        description: 'Write or overwrite a file within the workspace.',
        parameters: {
            type: 'object',
            properties: {
                relativePath: { type: 'string', description: 'e.g., "index.js"' },
                content: { type: 'string' }
            },
            required: ['relativePath', 'content']
        }
    },
    {
        name: 'runCommand',
        description: 'Execute a command in the terminal. (Restricted to specific allowed commands).',
        parameters: {
            type: 'object',
            properties: { command: { type: 'string', description: 'e.g., "npm install"' } },
            required: ['command']
        }
    }
];

// --- メインロジック ---
const messages = [
    {
        role: 'system',
        content: `You are a self-improving coding agent. You operate within the directory: ${BASE_DIR}.
You have permission to read/write files in this directory and execute allowed commands.
If you need to update your own logic or add features, you can modify 'index.js' directly.`
    }
];

async function callOpenRouter() {
    try {
        const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${API_KEY}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': 'https://localhost:3000', // OpenRouter用ダミー
                'X-Title': 'Mini Coding Agent'
            },
            body: JSON.stringify({
                model: MODEL,
                messages: messages,
                functions: toolDeclarations,
                function_call: 'auto'
            })
        });

        const data = await response.json();
        if (!data.choices || data.choices.length === 0) {
            console.error('API Error:', data);
            return null;
        }
        return data.choices[0].message;
    } catch (err) {
        console.error('Fetch error:', err);
        return null;
    }
}

async function handleConversation(userPrompt) {
    if (userPrompt) {
        messages.push({ role: 'user', content: userPrompt });
    }

    const aiMessage = await callOpenRouter();
    if (!aiMessage) return;

    messages.push(aiMessage);

    if (aiMessage.function_call) {
        const { name, arguments: argsString } = aiMessage.function_call;
        const args = JSON.parse(argsString);
        
        console.log(`\n🤖 [Agent wants to call function]: ${name}`, args);
        
        // ツールの実行
        const toolResult = await tools[name](args);
        console.log(`📝 [Tool Output]:\n${toolResult}\n`);

        // 結果を履歴に戻して、再度AIの出力を待つ（ループ）
        messages.push({
            role: 'function',
            name: name,
            content: toolResult
        });
        await handleConversation(null); 
    } else {
        console.log(`\n🤖 [Agent]: ${aiMessage.content}`);
    }
}

// REPL（対話型インターフェース）の起動
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
console.log('⚡ Mini Coding Agent is ready. Type your command/request:');

function promptUser() {
    rl.question('\nYou > ', async (input) => {
        if (input.toLowerCase() === 'exit') {
            rl.close();
            return;
        }
        await handleConversation(input);
        promptUser();
    });
}

// package.jsonのtypeを確認、またはESM用に実行するために警告を回避
promptUser();
