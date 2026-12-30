import fengari from "fengari";
import type { Files } from "./files.ts";
import { parseMetrics } from "./ini.ts";

const { lua, lauxlib, lualib, to_luastring, to_jsstring } = fengari;

export type Frame = { f: number; d: number };
/** One picture or group of pictures of a noteskin, after its commands ran. */
export type Actor = {
  tex?: string; frames?: Frame[]; x: number; y: number; zx: number; zy: number; rot: number; alpha: number;
  r: number; g: number; b: number; add?: boolean; hidden?: boolean; kids: Actor[];
};

const EXT = /\.(redir|lua|png|jpe?g|bmp|gif)$/i;
const HINTS = /^( \d+x\d+)?( ?\([^)]*\))*$/;

/** Finds "Down Tap Note" as "Down Tap Note 1x8 (doubleres).png", the way Etterna does. */
function match(files: Files, dir: string, name: string): string | null {
  const sub = name.replaceAll("\\", "/").split("/"), start = sub.pop()!.toLowerCase();
  let near: string | null = null;
  for (const [file, path] of files.list([dir, ...sub].join("/"))) {
    const low = file.toLowerCase();
    if (!low.startsWith(start) || !EXT.test(low)) continue;
    if (low === start || HINTS.test(low.replace(EXT, "").slice(start.length))) return path;
    near ??= path;
  }
  return near;
}

/** Runs a noteskin's own Lua with stand-ins for Etterna's functions and records what it would draw. */
export class NoteskinLua {
  dirs: string[] = [];
  missing: string | null = null;
  private L: any;
  private files: Files;
  private metrics: Map<string, Map<string, string>>[] = [];

  constructor(files: Files, dir: string, dirOf: (name: string) => string | null) {
    this.files = files;
    const seen = new Set<string>();
    for (let at: string | null = dir; at !== null && !seen.has(at.toLowerCase());) {
      seen.add(at.toLowerCase());
      this.dirs.push(at);
      const m = parseMetrics(files.text(`${at}/metrics.ini`) ?? "");
      this.metrics.push(m);
      const next = m.get("global")?.get("fallbacknoteskin");
      let to: string | null = next ? dirOf(next) : null;
      if (next && !to) this.missing = next;
      if (!to) to = [dirOf("default"), dirOf("common")].find((d) => d && !seen.has(d.toLowerCase())) ?? null;
      at = /(^|\/)common$/i.test(at) ? null : to;
    }
    this.start();
  }

  metric(group: string, name: string): string | undefined {
    for (const m of this.metrics) { const v = m.get(group.toLowerCase())?.get(name.toLowerCase()); if (v !== undefined) return v; }
    return undefined;
  }
  number(name: string, or = 0): number { const v = parseFloat(this.metric("NoteDisplay", name) ?? ""); return Number.isFinite(v) ? v : or; }

  private path(button: string, element: string): string | null {
    const seek = (name: string): string | null => { for (const d of this.dirs) { const p = match(this.files, d, name); if (p) return p; } return null; };
    let at = seek(button ? `${button} ${element}` : element) ?? (button ? seek(`Fallback ${element}`) : null);
    for (let i = 0; at && /\.redir$/i.test(at) && i < 20; i++) at = seek((this.files.text(at) ?? "").trim());
    return at;
  }
  private resolve(name: string, dir: string): string | null {
    if (this.files.has(name)) return name;
    for (const d of [dir, ...this.dirs]) { const p = match(this.files, d, name); if (p) return p; }
    return null;
  }
  private source(path: string): string | null {
    const text = this.files.text(path);
    if (text === undefined) return null;
    // cmd(zoom,1;linear,.1) is StepMania's own syntax, not Lua
    let out = "", i = 0;
    for (const m of text.matchAll(/\bcmd\s*\(/g)) {
      if (m.index < i) continue;
      let end = m.index + m[0].length, depth = 1;
      while (end < text.length && depth) { if (text[end] === "(") depth++; else if (text[end] === ")") depth--; end++; }
      out += text.slice(i, m.index) + `__cmds([==[${text.slice(m.index + m[0].length, end - 1)}]==])`;
      i = end;
    }
    return out + text.slice(i);
  }

  private start(): void {
    const L = (this.L = lauxlib.luaL_newstate());
    // no io, os, package or debug: a skin can compute and nothing else
    for (const [name, open] of [["_G", lualib.luaopen_base], ["string", lualib.luaopen_string], ["table", lualib.luaopen_table], ["math", lualib.luaopen_math]] as const) {
      lauxlib.luaL_requiref(L, to_luastring(name), open, 1);
      lua.lua_pop(L, 1);
    }
    const give = (name: string, fn: (a: string, b: string) => string | null | undefined): void => {
      lua.lua_pushcfunction(L, (S: any) => {
        const arg = (n: number): string => { const s = lua.lua_tostring(S, n); return s ? to_jsstring(s) : ""; };
        const out = fn(arg(1), arg(2));
        if (out == null) lua.lua_pushnil(S); else lua.lua_pushstring(S, to_luastring(out));
        return 1;
      });
      lua.lua_setglobal(L, to_luastring(name));
    };
    give("__source", (p) => this.source(p));
    give("__path", (b, e) => this.path(b, e));
    give("__resolve", (n, d) => this.resolve(n, d));
    give("__metric", (g, k) => this.metric(g, k));
    this.run(PRELUDE);
    for (const d of [...this.dirs].reverse()) if (this.files.has(`${d}/NoteSkin.lua`)) this.run(`__skin = __run(${JSON.stringify(`${d}/NoteSkin.lua`)}, __skin) or __skin`);
  }
  private run(code: string): string {
    const L = this.L, base = lua.lua_gettop(L);
    let steps = 0;
    lua.lua_sethook(L, (S: any) => { if (++steps > 200) lauxlib.luaL_error(S, to_luastring("this skin's Lua takes too long")); }, lua.LUA_MASKCOUNT, 100000);
    const bad = lauxlib.luaL_loadstring(L, to_luastring(code)) || lua.lua_pcall(L, 0, 1, 0);
    const s = lua.lua_tostring(L, -1), text = s ? to_jsstring(s) : "";
    lua.lua_settop(L, base);
    if (bad) throw new Error(text);
    return text;
  }

  /** What the skin draws for one element, or null if it draws nothing. */
  element(button: string, element: string, spriteOnly = false, commands: string[] = []): Actor | null {
    const text = this.run(`return __element(${JSON.stringify(button)}, ${JSON.stringify(element)}, ${spriteOnly}, {${commands.map((c) => JSON.stringify(c)).join(",")}})`);
    return text ? JSON.parse(text) as Actor : null;
  }
}

const PRELUDE = String.raw`
unpack = table.unpack; loadstring = load; math.mod = math.fmod; math.pow = function(a, b) return a ^ b end
table.getn = function(t) return #t end
collectgarbage = function() return 0 end; print = function() end; dofile = nil
local dirs, vars = {}, {}
function Var(n) return vars[n] end

-- anything of Etterna's that isn't here answers with itself, so asking it things does no harm
local none; none = setmetatable({}, {__index = function() return none end, __call = function() return none end, __concat = function() return "" end,
  __add = function() return 0 end, __sub = function() return 0 end, __mul = function() return 0 end, __div = function() return 0 end,
  __unm = function() return 0 end, __lt = function() return false end, __le = function() return false end, __len = function() return 0 end})
setmetatable(_G, {__index = function(_, k) if type(k) == "string" and k:match("^[A-Z][A-Z_0-9]+$") then return none end end})

local actor = {}
actor.__concat = function(a, b)
  if type(a) ~= "table" then return b end
  if type(b) == "table" then for k, v in pairs(b) do if type(k) == "number" then a[#a + 1] = v else a[k] = v end end end
  return a
end
Def = setmetatable({}, {__index = function(_, class) return function(t)
  t = t or {}; t.__class = class; t.__dir = t.__dir or dirs[#dirs] or ""
  return setmetatable(t, actor)
end end})
Sprite = {LinearFrames = function(n, sec) local t = {}; for i = 1, n do t[i] = {Frame = i - 1, Delay = sec / n} end return t end}

function color(s)
  if type(s) ~= "string" then return s end
  local h = s:match("^#(%x+)$")
  if h then local t = {}; for p in h:gmatch("%x%x") do t[#t + 1] = tonumber(p, 16) / 255 end t[4] = t[4] or 1; return t end
  local t = {}; for p in s:gmatch("[^,]+") do t[#t + 1] = tonumber(p) or 1 end t[4] = t[4] or 1; return t
end

function __run(path, ...)
  local src = __source(path)
  if not src then error("missing file " .. path, 0) end
  local f, e = load(src, "@" .. path)
  if not f then error(e, 0) end
  dirs[#dirs + 1] = path:match("^(.*)/") or ""
  local r = table.pack(pcall(f, ...))
  dirs[#dirs] = nil
  if not r[1] then error(r[2], 0) end
  return table.unpack(r, 2, r.n)
end
loadfile = function(p) return function(...) return __run(p, ...) end end
function LoadActor(p, ...)
  if type(p) == "table" then return p end
  local full = __resolve(tostring(p), dirs[#dirs] or "")
  if not full then error("missing file " .. tostring(p), 0) end
  if full:lower():match("%.lua$") then return (__run(full, ...)) end
  return Def.Sprite {Texture = full}
end

-- "zoom,1;linear,0.1" -> a function that calls self:zoom(1), self:linear(0.1)
function __cmds(s)
  local parts, buf, depth, quote = {{}}, "", 0, nil
  local function arg() local p = parts[#parts]; buf = buf:match("^%s*(.-)%s*$"); if buf ~= "" or #p > 0 then p[#p + 1] = buf end buf = "" end
  for c in (s .. ";"):gmatch(".") do
    if quote then if c == quote then quote = nil end buf = buf .. c
    elseif c == '"' or c == "'" then quote = c; buf = buf .. c
    elseif c == "(" then depth = depth + 1; buf = buf .. c
    elseif c == ")" then depth = depth - 1; buf = buf .. c
    elseif c == "," and depth == 0 then arg()
    elseif c == ";" and depth == 0 then arg(); parts[#parts + 1] = {}
    else buf = buf .. c end
  end
  local calls = {}
  for _, p in ipairs(parts) do if p[1] and p[1]:match("^[%w_]+$") then
    for i = 2, #p do
      if not (tonumber(p[i]) or p[i]:match("^[\"']") or p[i]:find("(", 1, true) or p[i] == "true" or p[i] == "false") then p[i] = string.format("%q", p[i]) end
    end
    local f = load("local self = ... ; self:" .. p[1] .. "(" .. table.concat(p, ",", 2) .. ")")
    if f then calls[#calls + 1] = f end
  end end
  return function(self) for _, f in ipairs(calls) do pcall(f, self) end end
end

local function getActor(button, element, only)
  local old = {vars.Button, vars.Element, vars.SpriteOnly, vars.Color}
  vars.Button, vars.Element, vars.SpriteOnly, vars.Color = button, element, only or nil, "4th"
  local ok, t = pcall(__skin.Load)
  vars.Button, vars.Element, vars.SpriteOnly, vars.Color = old[1], old[2], old[3], old[4]
  if not ok then error(t, 0) end
  return t
end
local function m(g, k) return __metric(g, k) end
NOTESKIN = {
  GetPath = function(_, b, e) return __path(b, e) or error("missing " .. b .. " " .. e, 0) end,
  GetMetric = function(_, g, k) return m(g, k) or "" end,
  GetMetricF = function(_, g, k) return tonumber(m(g, k)) or 0 end,
  GetMetricI = function(_, g, k) return math.floor(tonumber(m(g, k)) or 0) end,
  GetMetricB = function(_, g, k) local v = m(g, k); return v == "1" or v == "true" end,
  GetMetricA = function(_, g, k) return __cmds(m(g, k) or "") end,
  LoadActor = function(_, b, e) return getActor(b, e) end,
  GetSkin = function() return "" end,
}

local set = {}
local function num(v, d) return tonumber(v) or d end
local function tint(s, c, g, b, a)
  if type(c) == "string" then c = color(c) end
  if type(c) == "table" and c ~= none then c, g, b, a = c[1], c[2], c[3], c[4] end
  s.r, s.g, s.b, s.alpha = num(c, 1), num(g, 1), num(b, 1), num(a, 1)
end
set.x = function(s, v) s.x = num(v, 0) end
set.y = function(s, v) s.y = num(v, 0) end
set.xy = function(s, x, y) s.x, s.y = num(x, 0), num(y, 0) end
set.addx = function(s, v) s.x = s.x + num(v, 0) end
set.addy = function(s, v) s.y = s.y + num(v, 0) end
set.zoom = function(s, v) s.zx, s.zy = num(v, 1), num(v, 1) end
set.zoomx = function(s, v) s.zx = num(v, 1) end
set.zoomy = function(s, v) s.zy = num(v, 1) end
set.basezoomx = function(s, v) s.bx = num(v, 1) end
set.basezoomy = function(s, v) s.by = num(v, 1) end
set.rotationz = function(s, v) s.rot = num(v, 0) end
set.baserotationz = function(s, v) s.base = num(v, 0) end
set.diffuse = tint
set.diffusealpha = function(s, v) s.alpha = num(v, 1) end
set.effectcolor2 = function(s, ...) s.ramp = {...} end
set.diffuseramp = function(s) s.ramps = true end
set.stopeffect = function(s) s.ramps = false end
set.blend = function(s, v) s.add = tostring(v):lower():find("add") ~= nil end
set.visible = function(s, v) s.hidden = v == false or v == 0 or v == "false" end
set.setstate = function(s, v) s.state = num(v, 0) end

local function walk(t, cmds)
  if type(t) ~= "table" or not t.__class then return nil end
  local s = {x = 0, y = 0, zx = 1, zy = 1, bx = 1, by = 1, rot = 0, base = 0, alpha = 1, r = 1, g = 1, b = 1}
  local depth, self = 0, nil
  local function play(name)
    local f = t[name .. "Command"]
    if type(f) == "function" and depth < 8 then depth = depth + 1; pcall(f, self); depth = depth - 1 end
  end
  self = setmetatable({}, {__index = function(_, k)
    k = tostring(k):lower()
    if k == "playcommand" or k == "queuecommand" then return function(me, n) play(tostring(n)); return me end end
    if k:match("^get") then return function() return 0 end end
    local f = set[k]
    return function(me, ...) if f then f(s, ...) end return me end
  end})
  for _, c in ipairs(cmds) do play(c) end
  if s.ramps and s.ramp then local a = s.alpha; tint(s, table.unpack(s.ramp)); s.alpha = s.alpha * a end

  local out = {string.format('"x":%.4f,"y":%.4f,"zx":%.4f,"zy":%.4f,"rot":%.4f,"alpha":%.4f,"r":%.4f,"g":%.4f,"b":%.4f',
    s.x, s.y, s.zx * s.bx, s.zy * s.by, s.rot + s.base + num(t.BaseRotationZ, 0), s.alpha, s.r, s.g, s.b)}
  if s.hidden then out[#out + 1] = '"hidden":true' end
  if s.add then out[#out + 1] = '"add":true' end
  if t.Texture and t.Texture ~= none then
    local p = __resolve(tostring(t.Texture), t.__dir)
    if p then out[#out + 1] = '"tex":' .. string.format("%q", p):gsub("\\\n", "\\n") end
    local fr = {}
    if type(t.Frames) == "table" then
      local last = 0
      for _, f in ipairs(t.Frames) do last = num(f.Frame, last); fr[#fr + 1] = string.format('{"f":%d,"d":%.4f}', math.floor(last), num(f.Delay, 0.1)) end
    else
      local i = 0
      while t[string.format("Frame%04d", i)] do
        fr[#fr + 1] = string.format('{"f":%d,"d":%.4f}', math.floor(num(t[string.format("Frame%04d", i)], 0)), num(t[string.format("Delay%04d", i)], 0.1)); i = i + 1
      end
    end
    if s.state and fr[s.state + 1] then fr = {fr[s.state + 1]} end
    if #fr > 0 then out[#out + 1] = '"frames":[' .. table.concat(fr, ",") .. "]" end
  end
  local kids = {}
  for _, k in ipairs(t) do kids[#kids + 1] = walk(k, cmds) end
  out[#out + 1] = '"kids":[' .. table.concat(kids, ",") .. "]"
  return "{" .. table.concat(out, ",") .. "}"
end

function __element(button, element, only, extra)
  local cmds = {"Init", "On", "ReverseOn"}
  for _, c in ipairs(extra) do cmds[#cmds + 1] = c end
  return walk(getActor(button, element, only), cmds) or ""
end
`;
