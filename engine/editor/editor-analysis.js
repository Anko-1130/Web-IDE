const KEYWORDS = new Set((
  "as async await break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield true false null undefined"
).split(/\s+/));

const BUILTIN_TYPES = new Set((
  "Component Entity Vector2 Vector3 Vector4 Quaternion Matrix4 Transform Rigidbody Collider Input Time Math"
).split(/\s+/));

const OPEN_TO_CLOSE = new Map([["(", ")"], ["[", "]"], ["{", "}"]]);
const CLOSE_TO_OPEN = new Map([[")", "("], ["]", "["], ["}", "{"]]);

function isIdentifierStart(char) {
  return Boolean(char) && /[A-Za-z_$]/.test(char);
}

function isIdentifierPart(char) {
  return Boolean(char) && /[A-Za-z0-9_$]/.test(char);
}

function canStartRegularExpression(previousToken) {
  if (!previousToken) return true;
  if (previousToken.type === "keyword") {
    return new Set(["return", "throw", "case", "delete", "void", "typeof", "instanceof", "in", "of", "yield", "await"]).has(previousToken.value);
  }
  if (previousToken.type !== "punctuation") return false;
  return new Set(["(", "[", "{", "=", ":", ",", ";", "!", "?", "&", "|", "+", "-", "*", "%", "^", "~", "=>", "==", "===", "!=", "!==", "&&", "||", "??"]).has(previousToken.value);
}

/**
 * A bounded lexical scanner for the editor's lightweight diagnostics and
 * highlighting. It deliberately does not claim to be a TypeScript parser.
 */
export function tokenizeSource(input) {
  const source = String(input ?? "");
  const tokens = [];
  let index = 0;

  const push = (type, start, end, extra = {}) => {
    const token = { type, value: source.slice(start, end), start, end, ...extra };
    tokens.push(token);
    return token;
  };

  while (index < source.length) {
    const char = source[index];

    if (/\s/.test(char)) {
      index++;
      continue;
    }

    const start = index;
    const next = source[index + 1];

    if (char === "/" && next === "/") {
      index += 2;
      while (index < source.length && source[index] !== "\n") index++;
      push("comment", start, index);
      continue;
    }

    if (char === "/" && next === "*") {
      index += 2;
      let closed = false;
      while (index < source.length) {
        if (source[index] === "*" && source[index + 1] === "/") {
          index += 2;
          closed = true;
          break;
        }
        index++;
      }
      push(closed ? "comment" : "error", start, index, closed ? {} : {
        errorCode: "LEX_UNTERMINATED_COMMENT",
        message: "Block comment is not terminated."
      });
      continue;
    }

    if (char === "'" || char === '"' || char === "\u0060") {
      const quote = char;
      index++;
      let closed = false;
      while (index < source.length) {
        const current = source[index];
        if (current === "\\") {
          index = Math.min(source.length, index + 2);
          continue;
        }
        if (current === quote) {
          index++;
          closed = true;
          break;
        }
        if (quote !== "\u0060" && (current === "\n" || current === "\r")) break;
        index++;
      }
      push(closed ? "string" : "error", start, index, closed ? {} : {
        errorCode: "LEX_UNTERMINATED_STRING",
        message: "String literal is not terminated."
      });
      continue;
    }

    if (char === "/" && canStartRegularExpression(tokens[tokens.length - 1])) {
      index++;
      let inCharacterClass = false;
      let closed = false;
      while (index < source.length) {
        const current = source[index];
        if (current === "\\") {
          index = Math.min(source.length, index + 2);
          continue;
        }
        if (current === "[") inCharacterClass = true;
        else if (current === "]") inCharacterClass = false;
        else if (current === "/" && !inCharacterClass) {
          index++;
          while (isIdentifierPart(source[index])) index++;
          closed = true;
          break;
        } else if (current === "\n" || current === "\r") {
          break;
        }
        index++;
      }
      if (closed) {
        push("regex", start, index);
        continue;
      }
      index = start;
    }

    if (char === "@" && isIdentifierStart(next)) {
      index += 2;
      while (isIdentifierPart(source[index])) index++;
      push("decorator", start, index);
      continue;
    }

    if (isIdentifierStart(char)) {
      index++;
      while (isIdentifierPart(source[index])) index++;
      const value = source.slice(start, index);
      const type = KEYWORDS.has(value) ? "keyword"
        : BUILTIN_TYPES.has(value) ? "type"
        : "identifier";
      push(type, start, index);
      continue;
    }

    if (/[0-9]/.test(char)) {
      const match = source.slice(index).match(/^(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?[\d_]+)?n?)/);
      if (match) {
        index += match[0].length;
        push("number", start, index);
        continue;
      }
    }

    const operator = ["===", "!==", ">>>", "**=", "&&=", "||=", "??=", "=>", "==", "!=", "<=", ">=", "++", "--", "&&", "||", "??", "?.", "+=", "-=", "*=", "/=", "**", "<<", ">>", "..."]
      .find(candidate => source.startsWith(candidate, index));
    if (operator) {
      index += operator.length;
      push("punctuation", start, index);
      continue;
    }

    index++;
    push("punctuation", start, index);
  }

  return tokens;
}

function buildLineStarts(source) {
  const starts = [0];
  for (let index = 0; index < source.length; index++) {
    if (source.charCodeAt(index) === 10) starts.push(index + 1);
  }
  return starts;
}

function positionAt(lineStarts, offset) {
  let low = 0;
  let high = lineStarts.length;
  while (low + 1 < high) {
    const middle = (low + high) >>> 1;
    if (lineStarts[middle] <= offset) low = middle;
    else high = middle;
  }
  return { line: low + 1, column: offset - lineStarts[low] + 1 };
}

export function analyzeSource(input) {
  const source = String(input ?? "");
  const tokens = tokenizeSource(source);
  const lineStarts = buildLineStarts(source);
  const diagnostics = [];

  const addDiagnostic = (severity, code, message, offset, length = 1) => {
    const position = positionAt(lineStarts, offset);
    diagnostics.push({
      severity,
      code,
      message,
      line: position.line,
      column: position.column,
      endLine: position.line,
      endColumn: position.column + Math.max(1, length)
    });
  };

  const stack = [];
  for (const token of tokens) {
    if (token.type === "error") {
      addDiagnostic("error", token.errorCode, token.message, token.start, token.value.length);
      continue;
    }

    if (token.type === "comment") {
      const todo = /\b(TODO|FIXME)\b(?::\s*)?([^\n]*)/g;
      let match;
      while ((match = todo.exec(token.value)) !== null) {
        const kind = match[1];
        addDiagnostic(
          kind === "TODO" ? "info" : "warning",
          kind,
          match[2].trim() || (kind === "TODO" ? "Implementation is pending." : "This code needs attention."),
          token.start + match.index,
          kind.length
        );
      }
      continue;
    }

    if (token.type !== "punctuation") continue;
    const value = token.value;
    if (OPEN_TO_CLOSE.has(value)) {
      stack.push({ value, start: token.start });
      continue;
    }
    if (CLOSE_TO_OPEN.has(value)) {
      const top = stack[stack.length - 1];
      if (!top || top.value !== CLOSE_TO_OPEN.get(value)) {
        addDiagnostic("error", "PARSE_UNEXPECTED_CLOSER", "Unexpected closing delimiter '" + value + "'.", token.start);
      } else {
        stack.pop();
      }
    }
  }

  for (const open of stack) {
    addDiagnostic(
      "error",
      "PARSE_UNCLOSED_DELIMITER",
      "Opening delimiter '" + open.value + "' is not closed.",
      open.start
    );
  }

  diagnostics.sort((a, b) => a.line - b.line || a.column - b.column);
  return {
    diagnostics,
    lineCount: Math.max(1, lineStarts.length),
    tokenCount: tokens.length
  };
}
