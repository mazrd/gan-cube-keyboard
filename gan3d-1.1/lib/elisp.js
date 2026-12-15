// ══════════════════════════════════════════════════════════════
// 💘 mini-elisp — 魔方内置的 elisp 子集解释器 (借鉴 Emacs: 一切可编程)
//    reader → s-expr, eval → 特殊形式 + 内建 + 桥接函数, 持久全局环境, hooks
// ══════════════════════════════════════════════════════════════
'use strict';

class Sym {
    constructor(name) { this.name = name; }
    toString() { return this.name; }
}
const S = (n) => new Sym(n);
const isSym = (x) => x instanceof Sym;

function tokenize(src) {
    const toks = [];
    let i = 0;
    while (i < src.length) {
        const c = src[i];
        if (c === ';') { while (i < src.length && src[i] !== '\n') i++; continue; }
        if (/\s/.test(c)) { i++; continue; }
        if (c === '(' || c === ')' || c === "'") { toks.push(c); i++; continue; }
        if (c === '"') {
            let j = i + 1, s = '';
            while (j < src.length && src[j] !== '"') {
                if (src[j] === '\\' && j + 1 < src.length) { s += src[j + 1]; j += 2; }
                else { s += src[j]; j++; }
            }
            if (j >= src.length) throw new Error('elisp: 未闭合的字符串');
            toks.push({ str: s }); i = j + 1; continue;
        }
        let j = i;
        while (j < src.length && !/[\s()';"]/.test(src[j])) j++;
        toks.push(src.slice(i, j)); i = j;
    }
    return toks;
}

function parse(src) {
    const toks = tokenize(src);
    let pos = 0;
    function read() {
        if (pos >= toks.length) throw new Error('elisp: 意外结束');
        const t = toks[pos++];
        if (t === '(') {
            const list = [];
            while (pos < toks.length && toks[pos] !== ')') list.push(read());
            if (pos >= toks.length) throw new Error('elisp: 未闭合的 (');
            pos++; return list;
        }
        if (t === ')') throw new Error('elisp: 多余的 )');
        if (t === "'") return [S('quote'), read()];
        if (typeof t === 'object' && t.str !== undefined) return t.str;
        if (/^[+-]?\d+$/.test(t)) return parseInt(t, 10);
        if (/^[+-]?\d*\.\d+$/.test(t)) return parseFloat(t);
        return S(t);
    }
    const forms = [];
    while (pos < toks.length) forms.push(read());
    return forms;
}

class Env {
    constructor(parent) { this.vars = Object.create(parent ? parent.vars : null); this.parent = parent; }
    lookup(sym) {
        if (sym.name in this.vars) return this.vars[sym.name];
        throw new Error('elisp: 未定义变量 ' + sym.name);
    }
    set(sym, val) {
        let e = this;
        while (e) { if (sym.name in e.vars) { e.vars[sym.name] = val; return val; } e = e.parent; }
        return this.define(sym.name, val);   // elisp 语义: setq 未定义变量时自动定义
    }
    define(name, val) { this.vars[name] = val; return val; }
}

class Lambda {
    constructor(params, body, env, name) { this.params = params; this.body = body; this.env = env; this.name = name || 'lambda'; }
}

function fmt(spec, args) {
    let ai = 0;
    return String(spec).replace(/%[sd]/g, (m) => {
        const v = args[ai++];
        const s = (v === null || v === undefined) ? 'nil' : (v === true ? 't' : (Array.isArray(v) ? '(' + v.map(JSON.stringify).join(' ') + ')' : String(v)));
        return (m === '%d') ? String(Math.floor(Number(v) || 0)) : s;
    });
}
function lispStr(v) {
    if (v === null || v === undefined) return 'nil';
    if (v === true) return 't';
    if (isSym(v)) return v.name;
    if (Array.isArray(v)) return '(' + v.map(lispStr).join(' ') + ')';
    if (typeof v === 'object') { try { return JSON.stringify(v); } catch (e) { return String(v); } }
    return String(v);
}

function create(opts) {
    opts = opts || {};
    const global = new Env(null);
    const builtins = {};
    const userFns = {};          // defun 定义 (供 /preset/fns 列出)
    const hooks = {};            // Emacs 式 hooks: name -> [fn]
    let steps = 0;
    const MAX_STEPS = 200000;

    function defbuiltin(name, fn) { builtins[name] = fn; global.define(name, { builtin: name }); }
    function defun(name, params, body) {
        const lam = new Lambda(params, body, global, name);
        global.define(name, lam);
        if (lam.env === global) userFns[name] = lam;
        return name;
    }
    // 桥接 JS 函数 (系统标准库)
    function bridge(name, fn) { defbuiltin(name, function () { return fn.apply(null, arguments); }); }

    function call(fn, args, depth) {
        if (fn && fn.builtin) return builtins[fn.builtin].apply(null, args);
        if (fn instanceof Lambda) {
            const env = new Env(fn.env);
            fn.params.forEach((p, i) => env.define(p.name, args[i] === undefined ? null : args[i]));
            let out = null;
            for (const form of fn.body) out = eval1(form, env, depth + 1);
            return out;
        }
        throw new Error('elisp: 不可调用: ' + lispStr(fn));
    }

    function eval1(x, env, depth) {
        if (++steps > MAX_STEPS) throw new Error('elisp: 步数超限 (死循环?)');
        if (depth > 200) throw new Error('elisp: 递归过深');
        if (isSym(x)) {
            if (x.name === 'nil') return null;
            if (x.name === 't') return true;
            if (x.name in env.vars) return env.vars[x.name];
            if (x.name in builtins) return { builtin: x.name };
            throw new Error('elisp: 未定义 ' + x.name);
        }
        if (!Array.isArray(x)) return x;   // 字符串/数字/对象 自求值
        if (x.length === 0) return null;
        const head = x[0];
        const H = isSym(head) ? head.name : null;
        // —— 特殊形式 ——
        if (H === 'quote') return x[1] === undefined ? null : x[1];
        if (H === 'if') return eval1(x[1], env, depth + 1) ? eval1(x[2], env, depth + 1) : (x[3] !== undefined ? eval1(x[3], env, depth + 1) : null);
        if (H === 'progn') { let o = null; for (let i = 1; i < x.length; i++) o = eval1(x[i], env, depth + 1); return o; }
        if (H === 'let') {
            const e2 = new Env(env);
            for (const b of (x[1] || [])) { if (Array.isArray(b) && b[0]) e2.define(isSym(b[0]) ? b[0].name : b[0], b[1] !== undefined ? eval1(b[1], env, depth + 1) : null); }
            let o = null; for (let i = 2; i < x.length; i++) o = eval1(x[i], e2, depth + 1); return o;
        }
        if (H === 'let*') {
            const e2 = new Env(env);
            for (const b of (x[1] || [])) { if (Array.isArray(b) && b[0]) e2.define(isSym(b[0]) ? b[0].name : b[0], b[1] !== undefined ? eval1(b[1], e2, depth + 1) : null); }
            let o = null; for (let i = 2; i < x.length; i++) o = eval1(x[i], e2, depth + 1); return o;
        }
        if (H === 'setq') { let v = null; for (let i = 1; i + 1 < x.length; i += 2) v = env.set(x[i], eval1(x[i + 1], env, depth + 1)); return v; }
        if (H === 'defun') {
            const name = x[1].name;
            const params = (x[2] || []).map(p => isSym(p) ? p : S(String(p)));
            defun(name, params, x.slice(3));
            return name;
        }
        if (H === 'lambda') return new Lambda((x[1] || []).map(p => isSym(p) ? p : S(String(p))), x.slice(2), env);
        if (H === 'cond') { for (let i = 1; i < x.length; i++) { const c = x[i]; if (eval1(c[0], env, depth + 1)) { let o = null; for (let j = 1; j < c.length; j++) o = eval1(c[j], env, depth + 1); return o; } } return null; }
        if (H === 'and') { let v = true; for (let i = 1; i < x.length; i++) { v = eval1(x[i], env, depth + 1); if (!v) return v; } return v; }
        if (H === 'or') { let v = null; for (let i = 1; i < x.length; i++) { v = eval1(x[i], env, depth + 1); if (v) return v; } return v; }
        if (H === 'while') { let guard = 0; while (eval1(x[1], env, depth + 1)) { if (++guard > 100000) throw new Error('elisp: while 死循环'); for (let i = 2; i < x.length; i++) eval1(x[i], env, depth + 1); } return null; }
        if (H === 'interactive') return null;   // Emacs 标记: 忽略
        if (H === 'when') { if (!eval1(x[1], env, depth + 1)) return null; let o = null; for (let i = 2; i < x.length; i++) o = eval1(x[i], env, depth + 1); return o; }
        if (H === 'unless') { if (eval1(x[1], env, depth + 1)) return null; let o = null; for (let i = 2; i < x.length; i++) o = eval1(x[i], env, depth + 1); return o; }
        // —— 函数调用 ——
        const fn = eval1(head, env, depth + 1);
        const args = x.slice(1).map(a => eval1(a, env, depth + 1));
        return call(fn, args, depth);
    }

    function evalStr(src) {
        steps = 0;
        const forms = parse(String(src));
        let out = null;
        for (const f of forms) out = eval1(f, global, 0);
        return out;
    }

    // —— Emacs 式 hooks ——
    function addHook(name, fn) { (hooks[name] = hooks[name] || []).push(fn); return fn; }
    function runHooks(name, arg) {
        let out = null;
        for (const fn of (hooks[name] || [])) { try { out = call(fn, [arg], 0); } catch (e) { opts.onHookError && opts.onHookError(name, e); } }
        return out;
    }

    // —— 基础内建 (elisp 风格) ——
    defbuiltin('car', (l) => (Array.isArray(l) && l.length) ? l[0] : null);
    defbuiltin('cdr', (l) => (Array.isArray(l) && l.length) ? l.slice(1) : null);
    defbuiltin('cons', (a, d) => (Array.isArray(d) ? [a].concat(d) : [a, d]));
    defbuiltin('list', (...a) => a);
    defbuiltin('append', (...ls) => ls.reduce((a, l) => a.concat(Array.isArray(l) ? l : [l]), []));
    defbuiltin('length', (x) => (x === null || x === undefined) ? 0 : (Array.isArray(x) || typeof x === 'string') ? x.length : 1);
    defbuiltin('nth', (n, l) => (Array.isArray(l) ? (l[n] === undefined ? null : l[n]) : (n === 0 ? l : null)));
    defbuiltin('mapcar', (fn, l) => (Array.isArray(l) ? l.map(x => call(fn, [x], 0)) : []));
    defbuiltin('apply', (fn, ...a) => call(fn, a.slice(0, -1).concat(Array.isArray(a[a.length - 1]) ? a[a.length - 1] : [a[a.length - 1]]), 0));
    defbuiltin('funcall', (fn, ...a) => call(fn, a, 0));
    defbuiltin('not', (x) => !x); defbuiltin('null', (x) => x === null || x === undefined || x === false);
    defbuiltin('eq', (a, b) => a === b); defbuiltin('equal', (a, b) => JSON.stringify(a) === JSON.stringify(b) || a === b);
    defbuiltin('concat', (...ss) => ss.map(s => (s === null || s === undefined) ? '' : (Array.isArray(s) ? s.join('') : String(s))).join(''));
    defbuiltin('format', (spec, ...a) => fmt(spec, a));
    defbuiltin('number-to-string', (n) => String(n));
    defbuiltin('string-to-number', (s) => Number(s) || 0);
    defbuiltin('stringp', (x) => typeof x === 'string'); defbuiltin('numberp', (x) => typeof x === 'number');
    defbuiltin('symbolp', (x) => isSym(x) || typeof x === 'string');
    defbuiltin('listp', (x) => Array.isArray(x) || x === null);
    defbuiltin('+', (...a) => a.reduce((x, y) => x + y, 0));
    defbuiltin('-', (a, ...r) => r.length ? r.reduce((x, y) => x - y, a) : -a);
    defbuiltin('*', (...a) => a.reduce((x, y) => x * y, 1));
    defbuiltin('/', (a, ...r) => r.length ? r.reduce((x, y) => x / y, a) : 1 / a);
    defbuiltin('mod', (a, b) => a % b);
    defbuiltin('=', (a, b) => a === b); defbuiltin('<', (a, b) => a < b); defbuiltin('>', (a, b) => a > b);
    defbuiltin('<=', (a, b) => a <= b); defbuiltin('>=', (a, b) => a >= b);
    defbuiltin('message', (...a) => { const m = (typeof a[0] === 'string' && a.length > 1) ? fmt(a[0], a.slice(1)) : lispStr(a[0]); opts.print && opts.print(m); return m; });
    defbuiltin('prin1-to-string', (x) => lispStr(x));
    defbuiltin('get', (obj, k) => (obj && typeof obj === 'object') ? obj[String(k).replace(/^:/, '')] : null);
    defbuiltin('put', (obj, k, v) => { if (obj && typeof obj === 'object') obj[String(k).replace(/^:/, '')] = v; return v; });
    defbuiltin('add-hook', (name, fn) => addHook(String(name).replace(/^:/, ''), fn));
    defbuiltin('run-hooks', (name, arg) => runHooks(String(name).replace(/^:/, ''), arg));
    defbuiltin('random', (n) => Math.floor(Math.random() * (n || 100000)));

    return {
        eval: evalStr, parse, global, builtins, userFns, hooks,
        defun, bridge, addHook, runHooks,
        listFns: () => Object.keys(userFns).map(k => ({ name: k, params: userFns[k].params.map(p => p.name) })),
        str: lispStr
    };
}

module.exports = { create, Sym, parse };
