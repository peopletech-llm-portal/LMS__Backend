/**
 * Template Generator
 * Dynamically generates boilerplate code based on input schema
 */

const dataStructures = require('./dataStructures');

function generateTemplate({ language, problemType, inputSchema, outputType, functionName }) {
    const lang = language.toLowerCase();

    // Generate based on language
    switch (lang) {
        case 'python':
        case 'python3':
            return generatePythonTemplate({ problemType, inputSchema, outputType, functionName });
        case 'javascript':
            return generateJavaScriptTemplate({ problemType, inputSchema, outputType, functionName });
        case 'java':
            return generateJavaTemplate({ problemType, inputSchema, outputType, functionName });
        case 'cpp':
        case 'c':
            return generateCppTemplate({ problemType, inputSchema, outputType, functionName });
        default:
            throw new Error(`Unsupported language: ${language}`);
    }
}

// ===== PYTHON TEMPLATE GENERATION =====
function generatePythonTemplate({ problemType, inputSchema, outputType, functionName }) {
    let dataStructureDefs = '';
    let helperFunctions = '';
    let inputParsing = '';
    let outputFormatting = '';

    // Determine which data structures are needed
    const needsLinkedList = inputSchema.some(p => p.type === 'linkedlist') || outputType.type === 'linkedlist';
    const needsTree = inputSchema.some(p => p.type === 'tree') || outputType.type === 'tree';
    const needsGraph = inputSchema.some(p => p.type === 'graph') || outputType.type === 'graph';

    // Add data structure definitions
    if (needsLinkedList) {
        dataStructureDefs += dataStructures.python.ListNode + '\n\n';
        helperFunctions += dataStructures.python.arrayToLinkedList + '\n\n';
        helperFunctions += dataStructures.python.linkedListToArray + '\n\n';
    }

    if (needsTree) {
        dataStructureDefs += dataStructures.python.TreeNode + '\n\n';
        helperFunctions += dataStructures.python.arrayToTree + '\n\n';
        helperFunctions += dataStructures.python.treeToArray + '\n\n';
    }

    // Generate input parsing
    // Check if all parameters are simple types (int, float, string, bool)
    const allSimpleTypes = inputSchema.every(p =>
        ['int', 'float', 'string', 'bool'].includes(p.type)
    );

    if (allSimpleTypes && inputSchema.length > 1) {
        // Multiple simple parameters - read from single line, space-separated
        inputParsing += `    inputs = input().split()\n`;
        inputSchema.forEach((param, index) => {
            if (param.type === 'int') {
                inputParsing += `    ${param.name} = int(inputs[${index}])\n`;
            } else if (param.type === 'float') {
                inputParsing += `    ${param.name} = float(inputs[${index}])\n`;
            } else if (param.type === 'string') {
                inputParsing += `    ${param.name} = inputs[${index}]\n`;
            } else if (param.type === 'bool') {
                inputParsing += `    ${param.name} = inputs[${index}].lower() == 'true'\n`;
            }
        });
    } else {
        // Complex types or single parameter - read line by line
        inputSchema.forEach((param, index) => {
            if (param.type === 'int') {
                inputParsing += `    ${param.name} = int(input())\n`;
            } else if (param.type === 'float') {
                inputParsing += `    ${param.name} = float(input())\n`;
            } else if (param.type === 'string') {
                inputParsing += `    ${param.name} = input().strip()\n`;
            } else if (param.type === 'bool') {
                inputParsing += `    ${param.name} = input().strip().lower() == 'true'\n`;
            } else if (param.type === 'array<int>') {
                inputParsing += `    ${param.name} = list(map(int, input().split()))\n`;
            } else if (param.type === 'array<string>') {
                inputParsing += `    ${param.name} = input().split()\n`;
            } else if (param.type === 'linkedlist') {
                inputParsing += `    ${param.name}_arr = list(map(int, input().split()))\n`;
                inputParsing += `    ${param.name} = arrayToLinkedList(${param.name}_arr)\n`;
            } else if (param.type === 'tree') {
                inputParsing += `    ${param.name}_arr = input().split()\n`;
                inputParsing += `    ${param.name}_arr = [int(x) if x != 'null' else None for x in ${param.name}_arr]\n`;
                inputParsing += `    ${param.name} = arrayToTree(${param.name}_arr)\n`;
            }
        });
    }

    // Generate output formatting
    if (outputType.type === 'linkedlist') {
        outputFormatting = `    result_arr = linkedListToArray(result)\n    print(' '.join(map(str, result_arr)))`;
    } else if (outputType.type === 'tree') {
        outputFormatting = `    result_arr = treeToArray(result)\n    print(' '.join([str(x) if x is not None else 'null' for x in result_arr]))`;
    } else if (outputType.type === 'array<int>' || outputType.type === 'array<string>') {
        outputFormatting = `    print(' '.join(map(str, result)))`;
    } else {
        outputFormatting = `    print(result)`;
    }

    // Generate function signature
    const params = inputSchema.map(p => p.name).join(', ');
    const functionSignature = `def ${functionName}(${params}):`;

    // Generate starter code
    const starterCode = `${dataStructureDefs}${functionSignature}
    # Write your code here
    pass`;

    // Generate hidden main block
    const hiddenMainBlock = `${helperFunctions}if __name__ == '__main__':
${inputParsing}    result = ${functionName}(${params})
${outputFormatting}`;

    return {
        starterCode,
        hiddenMainBlock,
        dataStructureDefinitions: dataStructureDefs,
        functionSignature
    };
}

// ===== JAVASCRIPT TEMPLATE GENERATION =====
function generateJavaScriptTemplate({ problemType, inputSchema, outputType, functionName }) {
    let dataStructureDefs = '';
    let helperFunctions = '';
    let inputParsing = '';
    let outputFormatting = '';

    // Determine which data structures are needed
    const needsLinkedList = inputSchema.some(p => p.type === 'linkedlist') || outputType.type === 'linkedlist';
    const needsTree = inputSchema.some(p => p.type === 'tree') || outputType.type === 'tree';

    // Add data structure definitions
    if (needsLinkedList) {
        dataStructureDefs += dataStructures.javascript.ListNode + '\n\n';
        helperFunctions += dataStructures.javascript.arrayToLinkedList + '\n\n';
        helperFunctions += dataStructures.javascript.linkedListToArray + '\n\n';
    }

    if (needsTree) {
        dataStructureDefs += dataStructures.javascript.TreeNode + '\n\n';
        helperFunctions += dataStructures.javascript.arrayToTree + '\n\n';
        helperFunctions += dataStructures.javascript.treeToArray + '\n\n';
    }

    // Generate input parsing
    let lineIndex = 0;
    inputSchema.forEach((param) => {
        if (param.type === 'int') {
            inputParsing += `const ${param.name} = parseInt(lines[${lineIndex}]);\n`;
            lineIndex++;
        } else if (param.type === 'float') {
            inputParsing += `const ${param.name} = parseFloat(lines[${lineIndex}]);\n`;
            lineIndex++;
        } else if (param.type === 'string') {
            inputParsing += `const ${param.name} = lines[${lineIndex}].trim();\n`;
            lineIndex++;
        } else if (param.type === 'bool') {
            inputParsing += `const ${param.name} = lines[${lineIndex}].trim().toLowerCase() === 'true';\n`;
            lineIndex++;
        } else if (param.type === 'array<int>') {
            inputParsing += `const ${param.name} = lines[${lineIndex}].split(' ').map(Number);\n`;
            lineIndex++;
        } else if (param.type === 'array<string>') {
            inputParsing += `const ${param.name} = lines[${lineIndex}].split(' ');\n`;
            lineIndex++;
        } else if (param.type === 'linkedlist') {
            inputParsing += `const ${param.name}_arr = lines[${lineIndex}].split(' ').map(Number);\n`;
            inputParsing += `const ${param.name} = arrayToLinkedList(${param.name}_arr);\n`;
            lineIndex++;
        } else if (param.type === 'tree') {
            inputParsing += `const ${param.name}_arr = lines[${lineIndex}].split(' ').map(x => x === 'null' ? null : parseInt(x));\n`;
            inputParsing += `const ${param.name} = arrayToTree(${param.name}_arr);\n`;
            lineIndex++;
        }
    });

    // Generate output formatting
    if (outputType.type === 'linkedlist') {
        outputFormatting = `const resultArr = linkedListToArray(result);\nconsole.log(resultArr.join(' '));`;
    } else if (outputType.type === 'tree') {
        outputFormatting = `const resultArr = treeToArray(result);\nconsole.log(resultArr.map(x => x === null ? 'null' : x).join(' '));`;
    } else if (outputType.type === 'array<int>' || outputType.type === 'array<string>') {
        outputFormatting = `console.log(result.join(' '));`;
    } else {
        outputFormatting = `console.log(result);`;
    }

    // Generate function signature
    const params = inputSchema.map(p => p.name).join(', ');
    const functionSignature = `function ${functionName}(${params}) {`;

    // Generate starter code
    const starterCode = `${dataStructureDefs}${functionSignature}
    // Write your code here
}`;

    // Generate hidden main block
    const hiddenMainBlock = `${helperFunctions}const readline = require('readline');
const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

const lines = [];
rl.on('line', (line) => {
    lines.push(line);
}).on('close', () => {
    ${inputParsing}const result = ${functionName}(${params});
    ${outputFormatting}
});`;

    return {
        starterCode,
        hiddenMainBlock,
        dataStructureDefinitions: dataStructureDefs,
        functionSignature
    };
}

// ===== JAVA TEMPLATE GENERATION (Basic) =====
function generateJavaTemplate({ problemType, inputSchema, outputType, functionName }) {
    const params = inputSchema.map(p => `int ${p.name}`).join(', ');
    const functionSignature = `public static int ${functionName}(${params}) {`;

    const starterCode = `${functionSignature}
        // Write your code here
        return 0;
    }`;

    const hiddenMainBlock = `import java.util.*;

public class Main {
    ${starterCode}

    public static void main(String[] args) {
        Scanner scanner = new Scanner(System.in);
        // Add input parsing here
        scanner.close();
    }
}`;

    return {
        starterCode,
        hiddenMainBlock,
        dataStructureDefinitions: '',
        functionSignature
    };
}

// ===== C++ TEMPLATE GENERATION (Basic) =====
function generateCppTemplate({ problemType, inputSchema, outputType, functionName }) {
    const params = inputSchema.map(p => `int ${p.name}`).join(', ');
    const functionSignature = `int ${functionName}(${params}) {`;

    const starterCode = `${functionSignature}
    // Write your code here
    return 0;
}`;

    const hiddenMainBlock = `#include <iostream>
#include <vector>
using namespace std;

${starterCode}

int main() {
    // Add input parsing here
    return 0;
}`;

    return {
        starterCode,
        hiddenMainBlock,
        dataStructureDefinitions: '',
        functionSignature
    };
}

module.exports = {
    generateTemplate
};
