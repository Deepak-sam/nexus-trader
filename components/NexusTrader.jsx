"use client";
import { useState, useEffect, useRef, useCallback } from "react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";

// ═══════════════════════════════════════════════
// TECHNICAL INDICATORS
// ═══════════════════════════════════════════════
const calcRSI = (closes, p = 14) => {
  if (closes.length <= p) return 50;
  let g = 0, l = 0;
  for (let i = 1; i <= p; i++) { const d = closes[i] - closes[i-1]; d > 0 ? g += d : l -= d; }
  let ag = g/p, al = l/p;
  for (let i = p+1; i < closes.length; i++) {
    const d = closes[i]-closes[i-1];
    ag = (ag*(p-1)+Math.max(d,0))/p; al = (al*(p-1)+Math.max(-d,0))/p;
  }
  return al === 0 ? 100 : 100 - 100/(1 + ag/al);
};
const calcEMA = (a, p) => {
  if (a.length < p) return null; const k=2/(p+1);
  let e = a.slice(0,p).reduce((x,y)=>x+y)/p;
  for (let i=p; i<a.length; i++) e = a[i]*k + e*(1-k);
  return e;
};
const calcSMA = (a, p) => {
  if (a.length < p) return null;
  return a.slice(-p).reduce((x,y)=>x+y)/p;
};
const calcMACD = (c) => {
  const e12=calcEMA(c,12), e26=calcEMA(c,26);
  if (!e12||!e26) return {line:0,bullish:false,ema12:0,ema26:0};
  return {line:e12-e26, bullish:e12>e26, ema12:e12, ema26:e26};
};

// ═══════════════════════════════════════════════
// ALPACA PAPER TRADING API
// ═══════════════════════════════════════════════
const PAPER = "https://paper-api.alpaca.markets";
const DATA  = "https://data.alpaca.markets";
const mkH = k => ({"APCA-API-KEY-ID":k.key,"APCA-API-SECRET-KEY":k.secret,"Content-Type":"application/json"});
const apGet = async (url, k) => { try { const r=await fetch(url,{headers:mkH(k)}); return await r.json(); } catch(e){return {};} };
const getAccount   = k => apGet(`${PAPER}/v2/account`, k);
const getPositions = k => apGet(`${PAPER}/v2/positions`, k);
const getBars = (sym, k) => apGet(`${DATA}/v2/stocks/${sym}/bars?timeframe=1Day&limit=60&feed=iex`, k);
const placeOrder = async (k, sym, qty, side) => {
  try {
    const r = await fetch(`${PAPER}/v2/orders`, {
      method:"POST", headers:mkH(k),
      body: JSON.stringify({symbol:sym, qty:String(qty), side, type:"market", time_in_force:"day"})
    });
    return await r.json();
  } catch(e) { return {error:e.message}; }
};

// ═══════════════════════════════════════════════
// TELEGRAM ALERTS
// ═══════════════════════════════════════════════
const sendTelegram = async (token, chatId, text) => {
  if (!token || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: {"Content-Type":"application/json"},
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "Markdown" })
    });
  } catch(e) { console.warn("Telegram alert failed:", e); }
};

// ═══════════════════════════════════════════════
// CLAUDE AI ANALYSIS (with web search + news)
// ═══════════════════════════════════════════════
const aiAnalyze = async (sym, price, closes, rsi, macd, sma20, sma50) => {
  const priceTrend = closes.length >= 5
    ? ((closes[closes.length-1]-closes[closes.length-5])/closes[closes.length-5]*100).toFixed(2)
    : "0";

  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method:"POST", headers:{"Content-Type":"application/json"},
    body: JSON.stringify({
      model:"claude-sonnet-4-20250514", max_tokens:1200,
      tools: [{ type: "web_search_20250305", name: "web_search" }],
      messages:[{role:"user",content:`You are an expert quantitative trader. Analyze ${sym} using BOTH the technical data below AND recent news (use web search to find today's news for ${sym} stock).

TECHNICAL DATA:
Symbol: ${sym}
Current Price: $${price.toFixed(2)}
RSI(14): ${rsi.toFixed(1)} — ${rsi<30?"OVERSOLD ⚠️":rsi>70?"OVERBOUGHT ⚠️":"NEUTRAL"}
MACD Line: ${macd.line.toFixed(4)} — ${macd.bullish?"BULLISH":"BEARISH"}
EMA12: $${macd.ema12?.toFixed(2)||"N/A"} | EMA26: $${macd.ema26?.toFixed(2)||"N/A"}
SMA20: $${sma20?.toFixed(2)||"N/A"} — price ${price>(sma20||0)?"ABOVE (bullish)":"BELOW (bearish)"}
SMA50: $${sma50?.toFixed(2)||"N/A"} — price ${price>(sma50||0)?"ABOVE (bullish)":"BELOW (bearish)"}
5-day trend: ${priceTrend}%
Last 5 closes: ${closes.slice(-5).map(c=>"$"+c.toFixed(2)).join(" → ")}

After searching for news, respond with ONLY valid JSON (no markdown, no preamble):
{"action":"buy|sell|hold","confidence":0.0,"quantity":1,"reasoning":"2-3 sentence analysis including news impact.","key_signals":["signal1","signal2","signal3"],"risk_level":"low|medium|high","news_sentiment":"positive|negative|neutral","news_headline":"Brief headline or None if no news found"}`}]
    })
  });
  const d = await resp.json();
  // Find the last text block (after any tool_use/tool_result blocks)
  const textBlocks = (d.content||[]).filter(b => b.type === "text");
  const txt = textBlocks[textBlocks.length-1]?.text || "";
  try {
    const clean = txt.replace(/```json|```/g,"").trim();
    const jsonMatch = clean.match(/\{[\s\S]*\}/);
    return JSON.parse(jsonMatch ? jsonMatch[0] : clean);
  } catch {
    return {action:"hold",confidence:0.5,quantity:1,reasoning:txt||"Unable to parse response",key_signals:[],risk_level:"medium",news_sentiment:"neutral",news_headline:"N/A"};
  }
};

// ═══════════════════════════════════════════════
// THEME — Light & Colorful
// ═══════════════════════════════════════════════
const C = {
  bg:"#f0f4ff", surface:"#ffffff", panel:"#f8faff",
  border:"#e2e8f8", borderHi:"#c7d2f0",
  accent:"#4f6ef7", accentGlow:"rgba(79,110,247,0.12)", accentDim:"rgba(79,110,247,0.08)",
  buy:"#059669", buyGlow:"rgba(5,150,105,0.10)",
  sell:"#e11d48", sellGlow:"rgba(225,29,72,0.10)",
  hold:"#d97706", holdGlow:"rgba(217,119,6,0.10)",
  stop:"#ea580c", stopGlow:"rgba(234,88,12,0.10)",
  text:"#4a5580", textBri:"#1e2a52", textDim:"#94a3c4",
  headerBg:"linear-gradient(135deg,#4f6ef7 0%,#7c3aed 100%)",
  cardShadow:"0 2px 12px rgba(79,110,247,0.08)",
  cardShadowHover:"0 6px 24px rgba(79,110,247,0.14)",
};
const sigColor = a => ({buy:C.buy, sell:C.sell, hold:C.hold}[a] || C.text);
const sigBg    = a => ({buy:"#ecfdf5", sell:"#fff1f2", hold:"#fffbeb"}[a] || "#f8faff");
const sigBorder= a => ({buy:"#a7f3d0", sell:"#fecdd3", hold:"#fde68a"}[a] || C.border);
const sigGlow  = a => ({buy:C.buyGlow, sell:C.sellGlow, hold:C.holdGlow}[a] || "transparent");
const fmt = (n, d=2) => (n != null && !isNaN(n)) ? parseFloat(n).toFixed(d) : "—";
const newsColor = s => ({positive:C.buy, negative:C.sell, neutral:C.hold}[s] || C.text);

// ═══════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════
export default function NexusTrader() {
  // ── Auth ──
  const [keys, setKeys]           = useState({key:"", secret:""});
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connErr, setConnErr]     = useState("");

  // ── Data ──
  const [account, setAccount]     = useState(null);
  const [positions, setPositions] = useState([]);
  const [watchlist, setWatchlist] = useState(["AAPL","MSFT","NVDA","TSLA"]);
  const [stockData, setStockData] = useState({});
  const [analyzing, setAnalyzing] = useState({});
  const [tradeLog, setTradeLog]   = useState([]);

  // ── Bot ──
  const [botOn, setBotOn]     = useState(false);
  const [minConf, setMinConf] = useState(0.72);
  const [maxQty, setMaxQty]   = useState(2);
  const botRef     = useRef(null);
  const botOnRef   = useRef(false);
  const analyzeRef = useRef(null);
  const watchRef   = useRef(watchlist);

  // ── Stop-loss ──
  const [stopEnabled, setStopEnabled] = useState(false);
  const [stopType, setStopType]       = useState("fixed"); // "fixed" | "trailing" | "both"
  const [fixedStopPct, setFixedStopPct]       = useState(5);
  const [trailingStopPct, setTrailingStopPct] = useState(5);
  const highWaterRef = useRef({}); // { [symbol]: highWaterPrice }
  const stopEnabledRef    = useRef(false);
  const stopTypeRef       = useRef("fixed");
  const fixedStopPctRef   = useRef(5);
  const trailingStopPctRef= useRef(5);

  // ── Telegram ──
  const [tgToken, setTgToken]   = useState("");
  const [tgChatId, setTgChatId] = useState("");
  const [tgEnabled, setTgEnabled] = useState(false);
  const tgRef = useRef({ token:"", chatId:"", enabled:false });

  // ── UI ──
  const [selected, setSelected] = useState("AAPL");
  const [newSym, setNewSym]     = useState("");
  const [tab, setTab]           = useState("chart");
  const [manQty, setManQty]     = useState(1);
  const [configTab, setConfigTab] = useState("bot"); // "bot" | "stop" | "telegram"

  // keep refs in sync
  useEffect(() => { botOnRef.current = botOn; }, [botOn]);
  useEffect(() => { watchRef.current = watchlist; }, [watchlist]);
  useEffect(() => { stopEnabledRef.current = stopEnabled; }, [stopEnabled]);
  useEffect(() => { stopTypeRef.current = stopType; }, [stopType]);
  useEffect(() => { fixedStopPctRef.current = fixedStopPct; }, [fixedStopPct]);
  useEffect(() => { trailingStopPctRef.current = trailingStopPct; }, [trailingStopPct]);
  useEffect(() => { tgRef.current = { token:tgToken, chatId:tgChatId, enabled:tgEnabled }; }, [tgToken, tgChatId, tgEnabled]);

  // ── Font injection ──
  useEffect(() => {
    const link = document.createElement("link");
    link.href = "https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@600;700;800&family=DM+Sans:wght@300;400;500;600&display=swap";
    link.rel = "stylesheet"; document.head.appendChild(link);
    const sty = document.createElement("style");
    sty.textContent = `
      *{box-sizing:border-box;margin:0;padding:0;font-family:'DM Sans',sans-serif}
      body{background:#f0f4ff}
      ::-webkit-scrollbar{width:4px;height:4px;background:#f0f4ff}
      ::-webkit-scrollbar-thumb{background:#c7d2f0;border-radius:4px}
      @keyframes glow{0%,100%{box-shadow:0 0 0 3px rgba(79,110,247,0.15)}50%{box-shadow:0 0 0 6px rgba(79,110,247,0.25)}}
      @keyframes blink{0%,100%{opacity:1}50%{opacity:0.2}}
      @keyframes fadeUp{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
      @keyframes pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.04)}}
      @keyframes stopPulse{0%,100%{box-shadow:0 2px 8px rgba(234,88,12,0.15)}50%{box-shadow:0 4px 18px rgba(234,88,12,0.30)}}
      @keyframes shimmer{0%{background-position:-200% 0}100%{background-position:200% 0}}
      .glow{animation:glow 2s ease-in-out infinite}
      .blink{animation:blink 1.2s ease-in-out infinite}
      .fadeUp{animation:fadeUp .25s ease}
      .stopPulse{animation:stopPulse 1.8s ease-in-out infinite}
      .scan{display:none}
      input,button,select{font-family:'DM Sans',sans-serif!important}
      button:hover{filter:brightness(0.96)}
      .orb{font-family:'Plus Jakarta Sans',sans-serif!important;font-weight:800!important}
      .card{background:#fff;border-radius:12px;box-shadow:0 2px 12px rgba(79,110,247,0.08);border:1px solid #e2e8f8}
      select{appearance:none;cursor:pointer}
    `;
    document.head.appendChild(sty);
  }, []);

  // ── Portfolio refresh ──
  const refreshPortfolio = useCallback(async () => {
    const [acc, pos] = await Promise.all([getAccount(keys), getPositions(keys)]);
    if (acc?.equity) setAccount(acc);
    if (Array.isArray(pos)) setPositions(pos);
  }, [keys]);

  // ── Connect ──
  const connect = async () => {
    setConnecting(true); setConnErr("");
    const acc = await getAccount(keys);
    if (acc?.account_number) {
      setAccount(acc); setConnected(true);
      const pos = await getPositions(keys);
      if (Array.isArray(pos)) setPositions(pos);
    } else {
      setConnErr("Invalid API keys — check your Alpaca Paper Trading credentials.");
    }
    setConnecting(false);
  };

  // ── Telegram helper ──
  const tgAlert = useCallback((msg) => {
    const { token, chatId, enabled } = tgRef.current;
    if (enabled && token && chatId) sendTelegram(token, chatId, msg);
  }, []);

  // ── Log trade ──
  const logTrade = useCallback((sym, action, qty, price, confidence, reasoning, orderId, tag="") => {
    const entry = {
      id:Date.now(), time:new Date().toLocaleTimeString(),
      sym, action, qty, price, confidence, reasoning, tag,
      status: orderId && !String(orderId).includes("error") ? "✓ sent" : "✗ failed",
      orderId: String(orderId||"").slice(0,8)
    };
    setTradeLog(prev => [entry, ...prev.slice(0,99)]);
    // Telegram
    const emoji = action==="buy" ? "🟢" : action==="sell" ? "🔴" : "🟡";
    const tagLabel = tag ? ` [${tag}]` : "";
    tgAlert(`${emoji} *NEXUS${tagLabel}*\n${action.toUpperCase()} ${qty}x ${sym} @ $${price?.toFixed(2)}\nConf: ${(confidence*100).toFixed(0)}% | ${entry.status}\n_${reasoning?.slice(0,120)}_`);
  }, [tgAlert]);

  // ── Stop-Loss checker ──
  const checkStopLoss = useCallback((currPos, currStockData, keysRef) => {
    if (!stopEnabledRef.current || !currPos.length) return;
    const type = stopTypeRef.current;
    const fixedPct = fixedStopPctRef.current;
    const trailPct = trailingStopPctRef.current;

    currPos.forEach(pos => {
      const sym = pos.symbol;
      const entry = parseFloat(pos.avg_entry_price||0);
      const current = parseFloat(pos.current_price || currStockData[sym]?.price || 0);
      if (!entry || !current) return;

      // Update high water mark
      if (!highWaterRef.current[sym] || current > highWaterRef.current[sym]) {
        highWaterRef.current[sym] = current;
      }
      const hwm = highWaterRef.current[sym];

      let triggered = false;
      let reason = "";

      if ((type === "fixed" || type === "both")) {
        const dropFromEntry = ((current - entry) / entry) * 100;
        if (dropFromEntry <= -fixedPct) {
          triggered = true;
          reason = `Fixed stop: ${dropFromEntry.toFixed(2)}% from entry $${entry.toFixed(2)}`;
        }
      }
      if (!triggered && (type === "trailing" || type === "both")) {
        const dropFromHWM = ((current - hwm) / hwm) * 100;
        if (dropFromHWM <= -trailPct) {
          triggered = true;
          reason = `Trailing stop: ${dropFromHWM.toFixed(2)}% from high $${hwm.toFixed(2)}`;
        }
      }

      if (triggered) {
        const qty = Math.abs(parseInt(pos.qty)||1);
        placeOrder(keysRef, sym, qty, "sell").then(ord => {
          logTrade(sym, "sell", qty, current, 1.0, `🛑 STOP-LOSS — ${reason}`, ord.id||"error", "STOP");
          tgAlert(`🚨 *STOP-LOSS TRIGGERED*\nSold ${qty}x *${sym}* @ $${current.toFixed(2)}\n_${reason}_`);
          setTimeout(refreshPortfolio, 2500);
          delete highWaterRef.current[sym];
        });
      }
    });
  }, [logTrade, tgAlert, refreshPortfolio]);

  // ── Analyze a symbol ──
  const analyzeSymbol = useCallback(async (sym) => {
    setAnalyzing(a => ({...a, [sym]:true}));
    try {
      const bd = await getBars(sym, keys);
      const bars = bd.bars || [];
      if (bars.length < 27) {
        setAnalyzing(a=>({...a,[sym]:false})); return;
      }
      const closes = bars.map(b => b.c);
      const price = closes[closes.length-1];
      const prevClose = closes[closes.length-2];
      const rsi  = calcRSI(closes);
      const macd = calcMACD(closes);
      const sma20 = calcSMA(closes, 20);
      const sma50 = closes.length >= 50 ? calcSMA(closes,50) : calcSMA(closes, closes.length);

      const startIdx = closes.length - Math.min(30, closes.length);
      const chartData = bars.slice(-30).map((b, i) => ({
        date: b.t.slice(5,10),
        price: b.c,
        sma20: i >= 19 ? calcSMA(closes.slice(0, startIdx+i+1), 20) : null,
      }));

      const analysis = await aiAnalyze(sym, price, closes, rsi, macd, sma20, sma50);

      setStockData(prev => ({
        ...prev,
        [sym]: {
          price, prevClose,
          change: price-prevClose,
          changePct: ((price-prevClose)/prevClose)*100,
          rsi, macd, sma20, sma50, closes, chartData, analysis,
          updatedAt: new Date()
        }
      }));

      // Alert on high-confidence signal even without auto-trade
      if (analysis.confidence >= minConf && analysis.action !== "hold") {
        tgAlert(`📊 *NEXUS SIGNAL*\n${analysis.action.toUpperCase()} *${sym}* — ${(analysis.confidence*100).toFixed(0)}% conf\nNews: ${analysis.news_sentiment?.toUpperCase()||"?"} | ${analysis.news_headline||""}\n_${analysis.reasoning?.slice(0,120)}_`);
      }

      // Auto-trade
      if (botOnRef.current && analysis.confidence >= minConf && analysis.action !== "hold") {
        setPositions(currPos => {
          const hasPos = currPos.find(p => p.symbol === sym);
          if (analysis.action === "buy" && !hasPos) {
            const qty = Math.min(analysis.quantity||1, maxQty);
            placeOrder(keys, sym, qty, "buy").then(ord => {
              logTrade(sym,"buy",qty,price,analysis.confidence,analysis.reasoning,ord.id||"error","BOT");
              setTimeout(refreshPortfolio, 2500);
            });
          } else if (analysis.action === "sell" && hasPos) {
            const qty = Math.abs(parseInt(hasPos.qty)||1);
            placeOrder(keys, sym, qty, "sell").then(ord => {
              logTrade(sym,"sell",qty,price,analysis.confidence,analysis.reasoning,ord.id||"error","BOT");
              setTimeout(refreshPortfolio, 2500);
              delete highWaterRef.current[sym];
            });
          }
          return currPos;
        });
      }
    } catch(e) { console.error("analyzeSymbol:", e); }
    setAnalyzing(a => ({...a, [sym]:false}));
  }, [keys, minConf, maxQty, logTrade, tgAlert, refreshPortfolio]);

  useEffect(() => { analyzeRef.current = analyzeSymbol; }, [analyzeSymbol]);

  // ── Bot loop ──
  useEffect(() => {
    if (botOn && connected) {
      watchRef.current.forEach(sym => analyzeRef.current(sym));
      botRef.current = setInterval(async () => {
        if (!botOnRef.current) return;
        watchRef.current.forEach(sym => analyzeRef.current(sym));
        const pos = await getPositions(keys);
        if (Array.isArray(pos)) {
          setPositions(pos);
          // Run stop-loss check with fresh positions
          checkStopLoss(pos, {}, keys);
        }
      }, 5 * 60 * 1000);
    }
    return () => { if (botRef.current) clearInterval(botRef.current); };
  }, [botOn, connected, checkStopLoss, keys]);

  // ── Stop-loss: also check when positions update ──
  useEffect(() => {
    if (botOn && stopEnabled && positions.length > 0) {
      checkStopLoss(positions, stockData, keys);
    }
  }, [positions, botOn, stopEnabled, checkStopLoss, stockData, keys]);

  // ── Place manual order ──
  const execOrder = async (sym, side, qty) => {
    const ord = await placeOrder(keys, sym, qty, side);
    logTrade(sym, side, qty, stockData[sym]?.price||0, 1, "Manual order", ord.id||"error", "MANUAL");
    setTimeout(refreshPortfolio, 2500);
  };

  // ── Add to watchlist ──
  const addSym = () => {
    const s = newSym.trim().toUpperCase();
    if (s && !watchlist.includes(s)) {
      setWatchlist(w => [...w, s]); setNewSym("");
      if (connected) analyzeSymbol(s);
    }
  };

  // ════════════════════════════════════════
  // SETUP SCREEN
  // ════════════════════════════════════════
  if (!connected) {
    return (
      <div style={{background:"linear-gradient(135deg,#eef2ff 0%,#f5f3ff 50%,#fdf4ff 100%)",minHeight:"100vh",display:"flex",alignItems:"center",justifyContent:"center",padding:24,position:"relative"}}>
        <div className="scan"/>
        <div style={{width:"100%",maxWidth:460,position:"relative",zIndex:1}}>
          <div style={{textAlign:"center",marginBottom:36}}>
            <div className="orb" style={{fontSize:40,fontWeight:800,background:"linear-gradient(135deg,#4f6ef7,#7c3aed)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent",letterSpacing:4}}>NEXUS</div>
            <div className="orb" style={{fontSize:11,color:C.textDim,letterSpacing:5,marginTop:4}}>AI TRADING SYSTEM v2</div>
            <div style={{width:100,height:3,background:"linear-gradient(90deg,#4f6ef7,#7c3aed)",margin:"16px auto",borderRadius:2}}/>
            <div style={{fontSize:12,color:C.text,lineHeight:2.0}}>
              Claude AI · News Sentiment · Stop-Loss · Telegram Alerts
            </div>
            <div style={{display:"flex",justifyContent:"center",gap:8,marginTop:12,fontSize:10,flexWrap:"wrap"}}>
              {["RSI","MACD","SMA20","SMA50","AI SIGNALS","NEWS","STOP-LOSS","TELEGRAM"].map(t=>(
                <span key={t} style={{padding:"3px 10px",background:"#fff",border:`1px solid ${C.border}`,borderRadius:20,color:C.accent,fontWeight:500,boxShadow:"0 1px 4px rgba(79,110,247,0.08)"}}>{t}</span>
              ))}
            </div>
          </div>

          <div style={{background:"#fff",border:`1px solid ${C.border}`,borderRadius:16,padding:36,boxShadow:"0 8px 40px rgba(79,110,247,0.12)"}}>
            <div className="orb" style={{fontSize:9,color:C.textDim,letterSpacing:4,textAlign:"center",marginBottom:26}}>ALPACA PAPER TRADING CREDENTIALS</div>
            {[["key","API KEY ID","PKXXXXXXXXXX","text"],["secret","SECRET KEY","SKXXXXXXXXXXXXXXXXXX","password"]].map(([field,label,ph,type])=>(
              <div key={field} style={{marginBottom:20}}>
                <div style={{fontSize:9,color:C.textDim,letterSpacing:2,marginBottom:8,fontWeight:600}}>{label}</div>
                <input type={type} value={keys[field]} placeholder={ph}
                  onChange={e=>setKeys(k=>({...k,[field]:e.target.value}))}
                  onKeyDown={e=>e.key==="Enter"&&connect()}
                  style={{width:"100%",background:C.bg,border:`1.5px solid ${C.border}`,color:C.textBri,fontSize:13,padding:"11px 14px",borderRadius:10,outline:"none",transition:"border-color .2s"}}
                  onFocus={e=>e.target.style.borderColor=C.accent}
                  onBlur={e=>e.target.style.borderColor=C.border}
                />
              </div>
            ))}
            {connErr && <div style={{color:C.sell,fontSize:11,marginBottom:16,padding:"10px 14px",background:"#fff1f2",borderRadius:8,border:`1px solid #fecdd3`}}>{connErr}</div>}
            <button onClick={connect} disabled={connecting||!keys.key||!keys.secret}
              style={{width:"100%",background:connecting?"#e2e8f8":"linear-gradient(135deg,#4f6ef7,#7c3aed)",color:"#fff",border:"none",padding:"14px 0",borderRadius:10,cursor:"pointer",fontSize:13,fontWeight:700,letterSpacing:3,transition:"all .2s",boxShadow:connecting?"none":"0 4px 20px rgba(79,110,247,0.35)"}}>
              {connecting ? "CONNECTING..." : "CONNECT →"}
            </button>
            <div style={{marginTop:20,padding:14,background:"#f8faff",borderRadius:10,border:`1px solid ${C.border}`,fontSize:11,color:C.text,lineHeight:2.0}}>
              📋 Get free paper trading keys at <span style={{color:C.accent,fontWeight:600}}>alpaca.markets</span> → Paper Trading<br/>
              🔒 Keys stay in your browser — never sent externally<br/>
              📰 News sentiment powered by Claude web search<br/>
              🛑 Stop-loss + Telegram alerts in the bot panel
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ════════════════════════════════════════
  // MAIN DASHBOARD
  // ════════════════════════════════════════
  const eq     = parseFloat(account?.equity||0);
  const lastEq = parseFloat(account?.last_equity||eq);
  const dayPnL = eq - lastEq;
  const dayPct = lastEq > 0 ? (dayPnL/lastEq)*100 : 0;
  const bp     = parseFloat(account?.buying_power||0);
  const sd     = stockData[selected];
  const rsiCol = r => r < 30 ? C.buy : r > 70 ? C.sell : C.hold;

  return (
    <div style={{background:C.bg,height:"100vh",color:C.text,display:"flex",flexDirection:"column",overflow:"hidden",position:"relative"}}>
      <div className="scan"/>

      {/* ═══ HEADER BAR ═══ */}
      <div style={{position:"relative",zIndex:10,background:C.headerBg,padding:"10px 20px",display:"flex",alignItems:"center",gap:18,flexShrink:0,flexWrap:"wrap",boxShadow:"0 4px 24px rgba(79,110,247,0.25)"}}>
        <div className="orb" style={{fontSize:18,fontWeight:800,color:"#fff",letterSpacing:2,whiteSpace:"nowrap"}}>
          NEXUS <span style={{fontSize:9,opacity:.6,letterSpacing:3,fontWeight:400}}>v2</span>
        </div>
        <div style={{width:1,height:22,background:"rgba(255,255,255,0.25)"}}/>
        {[
          {l:"EQUITY",    v:`$${eq.toLocaleString("en",{minimumFractionDigits:2,maximumFractionDigits:2})}`, c:"#fff"},
          {l:"DAY P&L",   v:`${dayPnL>=0?"+":""}$${fmt(dayPnL)} (${fmt(dayPct)}%)`, c:dayPnL>=0?"#a7f3d0":"#fda4af"},
          {l:"BUYING PWR",v:`$${bp.toLocaleString("en",{minimumFractionDigits:2,maximumFractionDigits:2})}`, c:"rgba(255,255,255,0.8)"},
          {l:"POSITIONS", v:positions.length, c:"#fde68a"},
        ].map(s=>(
          <div key={s.l} style={{display:"flex",flexDirection:"column",gap:1}}>
            <div style={{fontSize:7,color:"rgba(255,255,255,0.55)",letterSpacing:2}}>{s.l}</div>
            <div style={{fontSize:13,color:s.c,fontWeight:600}}>{s.v}</div>
          </div>
        ))}
        <div style={{flex:1}}/>

        {/* Status badges */}
        {stopEnabled && (
          <div className="stopPulse" style={{display:"flex",alignItems:"center",gap:6,padding:"5px 12px",borderRadius:20,border:`1px solid rgba(234,88,12,0.4)`,color:"#fff",fontSize:9,letterSpacing:1,background:"rgba(234,88,12,0.25)"}}>
            🛑 {stopType.toUpperCase()} STOP {fixedStopPct}%
          </div>
        )}
        {tgEnabled && (
          <div style={{display:"flex",alignItems:"center",gap:5,padding:"5px 12px",borderRadius:20,border:"1px solid rgba(255,255,255,0.3)",color:"#fff",fontSize:9,letterSpacing:1,background:"rgba(255,255,255,0.15)"}}>
            ✈️ TG ON
          </div>
        )}
        <button onClick={refreshPortfolio}
          style={{background:"rgba(255,255,255,0.15)",border:"1px solid rgba(255,255,255,0.3)",color:"#fff",padding:"6px 14px",borderRadius:20,cursor:"pointer",fontSize:9,letterSpacing:1}}>
          ↺ REFRESH
        </button>
        <div onClick={()=>setBotOn(b=>!b)} className={botOn?"glow":""}
          style={{display:"flex",alignItems:"center",gap:8,padding:"7px 18px",borderRadius:20,cursor:"pointer",userSelect:"none",
            background:botOn?"rgba(5,150,105,0.9)":"rgba(255,255,255,0.15)",
            border:`1px solid ${botOn?"rgba(5,150,105,1)":"rgba(255,255,255,0.3)"}`,
            color:"#fff", fontSize:10, fontWeight:600, letterSpacing:2, transition:"all .2s"}}>
          <span className={botOn?"blink":""} style={{width:7,height:7,borderRadius:"50%",background:botOn?"#a7f3d0":"rgba(255,255,255,0.6)",display:"inline-block"}}/>
          {botOn ? "BOT ACTIVE" : "BOT  OFF"}
        </div>
      </div>

      {/* ═══ BODY ═══ */}
      <div style={{flex:1,display:"flex",overflow:"hidden",position:"relative",zIndex:1}}>

        {/* ── LEFT: Watchlist ── */}
        <div style={{width:200,background:C.surface,borderRight:`1px solid ${C.border}`,display:"flex",flexDirection:"column",flexShrink:0,boxShadow:"2px 0 8px rgba(79,110,247,0.05)"}}>
          <div style={{padding:"14px 14px 10px",borderBottom:`1px solid ${C.border}`,background:"linear-gradient(135deg,#f0f4ff,#fff)"}}>
            <div style={{fontSize:9,color:C.textDim,letterSpacing:3,marginBottom:10,fontWeight:600}}>WATCHLIST</div>
            <div style={{display:"flex",gap:5}}>
              <input value={newSym} onChange={e=>setNewSym(e.target.value.toUpperCase())} maxLength={5}
                placeholder="TICKER" onKeyDown={e=>e.key==="Enter"&&addSym()}
                style={{flex:1,background:C.bg,border:`1.5px solid ${C.border}`,color:C.textBri,fontSize:11,padding:"6px 9px",borderRadius:8,outline:"none",fontWeight:500}}
                onFocus={e=>e.target.style.borderColor=C.accent} onBlur={e=>e.target.style.borderColor=C.border}
              />
              <button onClick={addSym} style={{background:C.accent,color:"#fff",border:"none",padding:"6px 12px",borderRadius:8,cursor:"pointer",fontSize:14,fontWeight:700,boxShadow:`0 2px 8px ${C.accentGlow}`}}>+</button>
            </div>
          </div>

          <div style={{flex:1,overflowY:"auto"}}>
            {watchlist.map(sym=>{
              const d = stockData[sym];
              const sig = d?.analysis?.action;
              const busy = analyzing[sym];
              const isSel = sym===selected;
              const news = d?.analysis?.news_sentiment;
              return (
                <div key={sym} onClick={()=>{setSelected(sym);if(!stockData[sym])analyzeSymbol(sym);}}
                  style={{padding:"11px 14px",borderBottom:`1px solid ${C.border}`,cursor:"pointer",transition:"all .15s",
                    background:isSel?"linear-gradient(135deg,#eef2ff,#f5f3ff)":"transparent",
                    borderLeft:`3px solid ${isSel?C.accent:"transparent"}`,
                    boxShadow:isSel?"inset 0 0 0 0 transparent":"none"}}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:3}}>
                    <span style={{color:C.textBri,fontSize:13,fontWeight:600}}>{sym}</span>
                    {busy && <span className="blink" style={{fontSize:8,color:C.accent}}>AI●</span>}
                    {sig&&!busy&&(
                      <span style={{fontSize:8,padding:"1px 5px",borderRadius:2,background:sigGlow(sig),color:sigColor(sig),fontWeight:700,letterSpacing:1}}>
                        {sig.toUpperCase()}
                      </span>
                    )}
                  </div>
                  {d ? (
                    <>
                      <div style={{fontSize:12,color:C.textBri}}>${fmt(d.price)}</div>
                      <div style={{fontSize:9,color:d.changePct>=0?C.buy:C.sell}}>
                        {d.changePct>=0?"▲":"▼"} {fmt(Math.abs(d.changePct))}%
                      </div>
                      {news && (
                        <div style={{fontSize:8,color:newsColor(news),marginTop:3,letterSpacing:1}}>
                          {news==="positive"?"📰 ▲":news==="negative"?"📰 ▼":"📰 ◆"} NEWS {news.toUpperCase()}
                        </div>
                      )}
                      {d.analysis?.confidence>0&&(
                        <div style={{marginTop:5,height:2,background:C.border,borderRadius:1}}>
                          <div style={{height:"100%",width:`${d.analysis.confidence*100}%`,background:sigColor(sig),transition:"width 1s",borderRadius:1}}/>
                        </div>
                      )}
                    </>
                  ) : <div style={{fontSize:9,color:C.textDim,marginTop:3}}>tap to scan</div>}
                  <div style={{display:"flex",gap:4,marginTop:6}}>
                    <button onClick={e=>{e.stopPropagation();analyzeSymbol(sym);}}
                      style={{fontSize:7,background:"transparent",border:`1px solid ${C.border}`,color:C.textDim,padding:"2px 7px",borderRadius:2,cursor:"pointer",letterSpacing:1}}>
                      SCAN
                    </button>
                    <button onClick={e=>{e.stopPropagation();setWatchlist(w=>w.filter(s=>s!==sym));setStockData(d=>{const n={...d};delete n[sym];return n;});if(selected===sym)setSelected(watchlist[0]);}}
                      style={{marginLeft:"auto",fontSize:8,background:"transparent",border:"none",color:C.textDim,cursor:"pointer",padding:"0 2px"}}>✕</button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Bot/Stop/Telegram config */}
          <div style={{padding:"8px 10px",borderTop:`1px solid ${C.border}`,fontSize:9}}>
            {/* Config tab switcher */}
            <div style={{display:"flex",gap:0,marginBottom:10,background:C.bg,borderRadius:3,overflow:"hidden",border:`1px solid ${C.border}`}}>
              {[["bot","⚙"],["stop","🛑"],["tg","✈️"]].map(([t,icon])=>(
                <div key={t} onClick={()=>setConfigTab(t)}
                  style={{flex:1,padding:"4px 0",textAlign:"center",cursor:"pointer",fontSize:9,letterSpacing:1,
                    background:configTab===t?C.borderHi:"transparent",color:configTab===t?C.textBri:C.textDim,transition:"all .15s"}}>
                  {icon}
                </div>
              ))}
            </div>

            {/* BOT CONFIG */}
            {configTab==="bot"&&(
              <>
                <div style={{fontSize:7,color:C.textDim,letterSpacing:4,marginBottom:8}}>BOT CONFIG</div>
                {[{l:"MIN CONF",v:minConf,sv:setMinConf,mn:0.5,mx:1,st:0.05},{l:"MAX QTY",v:maxQty,sv:setMaxQty,mn:1,mx:10,st:1}].map(cfg=>(
                  <div key={cfg.l} style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:7}}>
                    <span style={{color:C.text,fontSize:9}}>{cfg.l}</span>
                    <input type="number" value={cfg.v} min={cfg.mn} max={cfg.mx} step={cfg.st}
                      onChange={e=>cfg.sv(parseFloat(e.target.value)||cfg.mn)}
                      style={{width:48,background:C.bg,border:`1px solid ${C.border}`,color:C.textBri,fontSize:9,padding:"3px 6px",textAlign:"right",outline:"none",borderRadius:2}}
                    />
                  </div>
                ))}
                <div style={{marginTop:6,fontSize:8,color:C.textDim,lineHeight:1.9,padding:"6px 8px",background:C.bg,borderRadius:3}}>
                  Scans every 5 min<br/>Market orders · Day TIF
                </div>
              </>
            )}

            {/* STOP-LOSS CONFIG */}
            {configTab==="stop"&&(
              <>
                <div style={{fontSize:7,color:C.textDim,letterSpacing:4,marginBottom:8}}>STOP-LOSS</div>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
                  <span style={{color:C.text,fontSize:9}}>ENABLED</span>
                  <div onClick={()=>setStopEnabled(s=>!s)}
                    style={{width:32,height:16,borderRadius:8,cursor:"pointer",position:"relative",
                      background:stopEnabled?C.stop:C.border,transition:"background .2s"}}>
                    <div style={{position:"absolute",top:2,left:stopEnabled?16:2,width:12,height:12,borderRadius:"50%",background:stopEnabled?"#fff":C.textDim,transition:"left .2s"}}/>
                  </div>
                </div>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:7}}>
                  <span style={{color:C.text,fontSize:9}}>TYPE</span>
                  <select value={stopType} onChange={e=>setStopType(e.target.value)}
                    style={{background:C.bg,border:`1px solid ${C.border}`,color:C.textBri,fontSize:8,padding:"3px 4px",borderRadius:2,outline:"none"}}>
                    <option value="fixed">FIXED</option>
                    <option value="trailing">TRAIL</option>
                    <option value="both">BOTH</option>
                  </select>
                </div>
                {(stopType==="fixed"||stopType==="both")&&(
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:7}}>
                    <span style={{color:C.text,fontSize:9}}>FIXED %</span>
                    <input type="number" value={fixedStopPct} min={1} max={20} step={0.5}
                      onChange={e=>setFixedStopPct(parseFloat(e.target.value)||5)}
                      style={{width:48,background:C.bg,border:`1px solid ${C.border}`,color:C.stop,fontSize:9,padding:"3px 6px",textAlign:"right",outline:"none",borderRadius:2}}
                    />
                  </div>
                )}
                {(stopType==="trailing"||stopType==="both")&&(
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:7}}>
                    <span style={{color:C.text,fontSize:9}}>TRAIL %</span>
                    <input type="number" value={trailingStopPct} min={1} max={20} step={0.5}
                      onChange={e=>setTrailingStopPct(parseFloat(e.target.value)||5)}
                      style={{width:48,background:C.bg,border:`1px solid ${C.border}`,color:C.stop,fontSize:9,padding:"3px 6px",textAlign:"right",outline:"none",borderRadius:2}}
                    />
                  </div>
                )}
                <div style={{padding:"6px 8px",background:C.stopGlow,borderRadius:3,border:`1px solid ${C.stop}33`,fontSize:8,color:C.stop,lineHeight:1.8}}>
                  {stopType==="fixed"&&`Sell if price drops ${fixedStopPct}%+ below entry`}
                  {stopType==="trailing"&&`Sell if price drops ${trailingStopPct}%+ from peak`}
                  {stopType==="both"&&`Fixed ${fixedStopPct}% + Trail ${trailingStopPct}%`}
                </div>
              </>
            )}

            {/* TELEGRAM CONFIG */}
            {configTab==="tg"&&(
              <>
                <div style={{fontSize:7,color:C.textDim,letterSpacing:4,marginBottom:8}}>TELEGRAM</div>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
                  <span style={{color:C.text,fontSize:9}}>ALERTS</span>
                  <div onClick={()=>setTgEnabled(s=>!s)}
                    style={{width:32,height:16,borderRadius:8,cursor:"pointer",position:"relative",
                      background:tgEnabled?C.accent:C.border,transition:"background .2s"}}>
                    <div style={{position:"absolute",top:2,left:tgEnabled?16:2,width:12,height:12,borderRadius:"50%",background:tgEnabled?"#000":C.textDim,transition:"left .2s"}}/>
                  </div>
                </div>
                <div style={{marginBottom:6}}>
                  <div style={{fontSize:7,color:C.textDim,letterSpacing:2,marginBottom:4}}>BOT TOKEN</div>
                  <input type="password" value={tgToken} placeholder="123456:ABC..." onChange={e=>setTgToken(e.target.value)}
                    style={{width:"100%",background:C.bg,border:`1px solid ${C.border}`,color:C.textBri,fontSize:8,padding:"4px 6px",borderRadius:2,outline:"none"}}
                    onFocus={e=>e.target.style.borderColor=C.accent} onBlur={e=>e.target.style.borderColor=C.border}
                  />
                </div>
                <div style={{marginBottom:8}}>
                  <div style={{fontSize:7,color:C.textDim,letterSpacing:2,marginBottom:4}}>CHAT ID</div>
                  <input type="text" value={tgChatId} placeholder="-100..." onChange={e=>setTgChatId(e.target.value)}
                    style={{width:"100%",background:C.bg,border:`1px solid ${C.border}`,color:C.textBri,fontSize:8,padding:"4px 6px",borderRadius:2,outline:"none"}}
                    onFocus={e=>e.target.style.borderColor=C.accent} onBlur={e=>e.target.style.borderColor=C.border}
                  />
                </div>
                <button onClick={()=>sendTelegram(tgToken,tgChatId,"🤖 *NEXUS* connected. Alerts active.")} disabled={!tgToken||!tgChatId}
                  style={{width:"100%",background:C.accentDim,border:`1px solid ${C.accent}44`,color:C.accent,fontSize:8,padding:"5px 0",borderRadius:2,cursor:"pointer",letterSpacing:2}}>
                  TEST PING
                </button>
                <div style={{marginTop:6,fontSize:7,color:C.textDim,lineHeight:1.8}}>
                  Alerts on: trades, signals,<br/>stop-loss, errors
                </div>
              </>
            )}
          </div>
        </div>

        {/* ── CENTER ── */}
        <div style={{flex:1,display:"flex",flexDirection:"column",overflow:"hidden"}}>

          {/* Stock header */}
          <div style={{padding:"12px 18px",borderBottom:`1px solid ${C.border}`,background:C.panel,flexShrink:0}}>
            {sd ? (
              <div style={{display:"flex",alignItems:"flex-start",gap:20,flexWrap:"wrap"}}>
                <div>
                  <div className="orb" style={{fontSize:20,fontWeight:800,color:C.textBri,letterSpacing:3}}>{selected}</div>
                  <div style={{fontSize:8,color:C.textDim,letterSpacing:2,marginTop:2}}>US EQUITY · PAPER · IEX</div>
                </div>
                <div>
                  <div style={{fontSize:24,fontWeight:600,color:C.textBri,lineHeight:1}}>${fmt(sd.price)}</div>
                  <div style={{fontSize:10,color:sd.changePct>=0?C.buy:C.sell,marginTop:2}}>
                    {sd.changePct>=0?"▲":"▼"} {fmt(Math.abs(sd.changePct))}% today
                  </div>
                </div>
                <div style={{display:"flex",gap:16,flexWrap:"wrap",alignItems:"center"}}>
                  {[
                    {l:"RSI 14",  v:fmt(sd.rsi,1),        c:rsiCol(sd.rsi||50)},
                    {l:"MACD",   v:fmt(sd.macd?.line,4),  c:sd.macd?.bullish?C.buy:C.sell},
                    {l:"SMA 20", v:`$${fmt(sd.sma20)}`,    c:sd.price>(sd.sma20||0)?C.buy:C.sell},
                    {l:"SMA 50", v:`$${fmt(sd.sma50)}`,    c:sd.price>(sd.sma50||0)?C.buy:C.sell},
                  ].map(ind=>(
                    <div key={ind.l}>
                      <div style={{fontSize:7,color:C.textDim,letterSpacing:2,marginBottom:2}}>{ind.l}</div>
                      <div style={{fontSize:12,color:ind.c,fontWeight:600}}>{ind.v}</div>
                    </div>
                  ))}
                  {sd.analysis?.news_sentiment && (
                    <div>
                      <div style={{fontSize:7,color:C.textDim,letterSpacing:2,marginBottom:2}}>NEWS</div>
                      <div style={{fontSize:12,color:newsColor(sd.analysis.news_sentiment),fontWeight:600}}>
                        {sd.analysis.news_sentiment==="positive"?"▲":sd.analysis.news_sentiment==="negative"?"▼":"◆"} {sd.analysis.news_sentiment.toUpperCase()}
                      </div>
                    </div>
                  )}
                </div>
                {sd.analysis&&(
                  <div style={{marginLeft:"auto",padding:"9px 16px",borderRadius:6,background:sigGlow(sd.analysis.action),border:`1px solid ${sigColor(sd.analysis.action)}44`,textAlign:"center",minWidth:90}}>
                    <div className="orb" style={{fontSize:16,fontWeight:800,color:sigColor(sd.analysis.action),letterSpacing:3}}>{sd.analysis.action.toUpperCase()}</div>
                    <div style={{fontSize:9,color:C.textDim,marginTop:1}}>{(sd.analysis.confidence*100).toFixed(0)}% conf</div>
                    {botOn&&sd.analysis.confidence>=minConf&&sd.analysis.action!=="hold"&&(
                      <div className="blink" style={{fontSize:8,color:C.buy,marginTop:3}}>● AUTO-EXEC</div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div style={{display:"flex",alignItems:"center",gap:16}}>
                <div className="orb" style={{fontSize:20,color:C.textBri,letterSpacing:3}}>{selected}</div>
                <button onClick={()=>analyzeSymbol(selected)}
                  style={{background:C.accent,color:"#000",border:"none",padding:"7px 16px",borderRadius:4,cursor:"pointer",fontSize:10,fontWeight:700,letterSpacing:3}}>
                  ANALYZE NOW
                </button>
              </div>
            )}
          </div>

          {/* Tabs */}
          <div style={{display:"flex",borderBottom:`1px solid ${C.border}`,background:C.surface,flexShrink:0}}>
            {["chart","ai","manual"].map(t=>(
              <div key={t} onClick={()=>setTab(t)}
                style={{padding:"9px 20px",fontSize:9,letterSpacing:3,cursor:"pointer",transition:"all .15s",
                  color:tab===t?C.accent:C.textDim, borderBottom:`2px solid ${tab===t?C.accent:"transparent"}`}}>
                {t.toUpperCase()}
              </div>
            ))}
          </div>

          {/* Tab content */}
          <div style={{flex:1,overflowY:"auto",padding:"16px 18px"}}>

            {/* ── CHART TAB ── */}
            {tab==="chart"&&(
              <div className="fadeUp">
                {sd?.chartData ? (
                  <>
                    <div style={{height:230,marginBottom:16}}>
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={sd.chartData}>
                          <CartesianGrid stroke={C.border} strokeDasharray="2 5" vertical={false}/>
                          <XAxis dataKey="date" tick={{fill:C.textDim,fontSize:8}} axisLine={false} tickLine={false} interval={4}/>
                          <YAxis tick={{fill:C.textDim,fontSize:8}} axisLine={false} tickLine={false} width={58}
                            tickFormatter={v=>`$${v.toFixed(0)}`} domain={["auto","auto"]}/>
                          <Tooltip contentStyle={{background:C.panel,border:`1px solid ${C.borderHi}`,borderRadius:5,fontSize:10}}
                            labelStyle={{color:C.textBri}}
                            formatter={(v,n)=>[v?`$${v.toFixed(2)}`:null, n==="price"?"Price":"SMA 20"]}/>
                          <Line type="monotone" dataKey="price" stroke={C.accent} dot={false} strokeWidth={2}/>
                          <Line type="monotone" dataKey="sma20" stroke={C.hold} dot={false} strokeWidth={1} strokeDasharray="4 3" connectNulls/>
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                    <div style={{display:"flex",gap:16,marginBottom:14,fontSize:9,color:C.textDim}}>
                      {[{c:C.accent,l:"Price"},{c:C.hold,l:"SMA 20",dash:true}].map(x=>(
                        <div key={x.l} style={{display:"flex",alignItems:"center",gap:6}}>
                          <div style={{width:16,height:2,background:x.c,borderRadius:1}}/>
                          <span>{x.l}</span>
                        </div>
                      ))}
                    </div>
                    <div style={{padding:14,background:C.panel,borderRadius:6,border:`1px solid ${C.border}`,marginBottom:12}}>
                      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
                        <div style={{fontSize:8,color:C.textDim,letterSpacing:3}}>RSI (14-PERIOD)</div>
                        <div style={{fontSize:13,color:rsiCol(sd.rsi||50),fontWeight:600}}>{fmt(sd.rsi,1)}</div>
                      </div>
                      <div style={{height:6,background:C.bg,borderRadius:3,overflow:"hidden",position:"relative"}}>
                        <div style={{position:"absolute",left:"30%",width:"40%",height:"100%",background:`${C.buy}10`,borderLeft:`1px solid ${C.buy}44`,borderRight:`1px solid ${C.sell}44`}}/>
                        <div style={{height:"100%",width:`${Math.min(100,sd.rsi||0)}%`,background:rsiCol(sd.rsi||50),borderRadius:3,transition:"width 1s"}}/>
                      </div>
                      <div style={{display:"flex",justifyContent:"space-between",fontSize:7,color:C.textDim,marginTop:5}}>
                        <span style={{color:C.buy}}>OVERSOLD &lt;30</span>
                        <span>NEUTRAL</span>
                        <span style={{color:C.sell}}>OVERBOUGHT &gt;70</span>
                      </div>
                    </div>
                    <div style={{padding:14,background:C.panel,borderRadius:6,border:`1px solid ${C.border}`}}>
                      <div style={{fontSize:8,color:C.textDim,letterSpacing:3,marginBottom:10}}>MACD</div>
                      <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10}}>
                        {[
                          {l:"MACD LINE",v:fmt(sd.macd?.line,4),c:sd.macd?.bullish?C.buy:C.sell},
                          {l:"SIGNAL",   v:sd.macd?.bullish?"BULLISH":"BEARISH",c:sd.macd?.bullish?C.buy:C.sell},
                          {l:"EMA 12",   v:`$${fmt(sd.macd?.ema12)}`,c:C.textBri},
                          {l:"EMA 26",   v:`$${fmt(sd.macd?.ema26)}`,c:C.textBri},
                        ].map(x=>(
                          <div key={x.l}>
                            <div style={{fontSize:7,color:C.textDim,marginBottom:3}}>{x.l}</div>
                            <div style={{fontSize:11,color:x.c,fontWeight:600}}>{x.v}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <div style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",height:320,gap:14}}>
                    <div style={{fontSize:11,color:C.textDim}}>No chart data for {selected}</div>
                    <button onClick={()=>analyzeSymbol(selected)}
                      style={{background:C.accent,color:"#000",border:"none",padding:"9px 22px",borderRadius:4,cursor:"pointer",fontSize:10,fontWeight:700,letterSpacing:4}}>
                      LOAD DATA
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* ── AI TAB ── */}
            {tab==="ai"&&(
              <div className="fadeUp">
                {analyzing[selected]&&!sd?.analysis&&(
                  <div style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",height:300,gap:12}}>
                    <div className="blink" style={{fontSize:13,color:C.accent}}>Claude is analyzing {selected}...</div>
                    <div style={{fontSize:10,color:C.textDim}}>Fetching bars → Computing indicators → Searching news → AI reasoning</div>
                  </div>
                )}
                {!analyzing[selected]&&!sd?.analysis&&(
                  <div style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",height:300,gap:14}}>
                    <div style={{fontSize:11,color:C.textDim}}>No AI analysis yet for {selected}</div>
                    <button onClick={()=>analyzeSymbol(selected)}
                      style={{background:C.accent,color:"#000",border:"none",padding:"9px 22px",borderRadius:4,cursor:"pointer",fontSize:10,fontWeight:700,letterSpacing:4}}>
                      RUN AI ANALYSIS
                    </button>
                  </div>
                )}
                {sd?.analysis&&(
                  <div style={{display:"flex",flexDirection:"column",gap:14}}>
                    {/* Main signal card */}
                    <div style={{padding:22,background:sigBg(sd.analysis.action),border:`1.5px solid ${sigBorder(sd.analysis.action)}`,borderRadius:12,boxShadow:`0 4px 16px ${sigGlow(sd.analysis.action)}`}}>
                      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:16}}>
                        <div>
                          <div style={{fontSize:7,color:C.textDim,letterSpacing:5,marginBottom:8}}>CLAUDE AI SIGNAL</div>
                          <div className="orb" style={{fontSize:30,fontWeight:900,color:sigColor(sd.analysis.action),letterSpacing:4,textShadow:`0 0 20px ${sigColor(sd.analysis.action)}66`}}>
                            {sd.analysis.action.toUpperCase()}
                          </div>
                        </div>
                        <div style={{textAlign:"right"}}>
                          <div style={{fontSize:7,color:C.textDim,letterSpacing:3,marginBottom:5}}>CONFIDENCE</div>
                          <div style={{fontSize:28,fontWeight:700,color:sigColor(sd.analysis.action),lineHeight:1}}>{(sd.analysis.confidence*100).toFixed(0)}%</div>
                          <div style={{fontSize:9,color:C.textDim,marginTop:4}}>
                            RISK: <span style={{color:sd.analysis.risk_level==="low"?C.buy:sd.analysis.risk_level==="high"?C.sell:C.hold,fontWeight:600}}>
                              {sd.analysis.risk_level?.toUpperCase()}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div style={{height:1,background:`${sigColor(sd.analysis.action)}33`,marginBottom:14}}/>
                      <div style={{fontSize:12,color:C.text,lineHeight:1.9}}>{sd.analysis.reasoning}</div>
                    </div>

                    {/* News Sentiment Card */}
                    {sd.analysis.news_sentiment && (
                      <div style={{padding:16,background:C.panel,borderRadius:6,border:`1px solid ${newsColor(sd.analysis.news_sentiment)}44`,background:`${newsColor(sd.analysis.news_sentiment)}08`}}>
                        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
                          <div style={{fontSize:7,color:C.textDim,letterSpacing:5}}>NEWS SENTIMENT</div>
                          <div style={{fontSize:11,color:newsColor(sd.analysis.news_sentiment),fontWeight:700,letterSpacing:2,padding:"2px 10px",borderRadius:3,border:`1px solid ${newsColor(sd.analysis.news_sentiment)}44`,background:`${newsColor(sd.analysis.news_sentiment)}15`}}>
                            {sd.analysis.news_sentiment==="positive"?"▲ POSITIVE":sd.analysis.news_sentiment==="negative"?"▼ NEGATIVE":"◆ NEUTRAL"}
                          </div>
                        </div>
                        {sd.analysis.news_headline && sd.analysis.news_headline !== "N/A" && (
                          <div style={{fontSize:11,color:C.textBri,lineHeight:1.7,padding:"8px 10px",background:C.bg,borderRadius:4,borderLeft:`2px solid ${newsColor(sd.analysis.news_sentiment)}`}}>
                            📰 {sd.analysis.news_headline}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Key signals */}
                    {sd.analysis.key_signals?.length>0&&(
                      <div style={{padding:16,background:C.panel,borderRadius:6,border:`1px solid ${C.border}`}}>
                        <div style={{fontSize:7,color:C.textDim,letterSpacing:5,marginBottom:12}}>SIGNALS DETECTED</div>
                        {sd.analysis.key_signals.map((s,i)=>(
                          <div key={i} style={{display:"flex",alignItems:"flex-start",gap:10,marginBottom:8}}>
                            <span style={{color:C.accent,fontSize:10,marginTop:2,flexShrink:0}}>◆</span>
                            <span style={{fontSize:12,color:C.text,lineHeight:1.6}}>{s}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Stop-loss info for open position */}
                    {stopEnabled && positions.find(p=>p.symbol===selected) && (
                      <div style={{padding:14,background:C.stopGlow,borderRadius:6,border:`1px solid ${C.stop}44`}}>
                        <div style={{fontSize:7,color:C.stop,letterSpacing:5,marginBottom:10}}>STOP-LOSS ACTIVE</div>
                        {(()=>{
                          const pos = positions.find(p=>p.symbol===selected);
                          const entry = parseFloat(pos.avg_entry_price||0);
                          const hwm = highWaterRef.current[selected] || parseFloat(pos.current_price||0);
                          return (
                            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,fontSize:10}}>
                              <div>
                                <div style={{fontSize:7,color:C.textDim,marginBottom:3}}>ENTRY</div>
                                <div style={{color:C.textBri,fontWeight:600}}>${entry.toFixed(2)}</div>
                              </div>
                              <div>
                                <div style={{fontSize:7,color:C.textDim,marginBottom:3}}>HIGH WATER</div>
                                <div style={{color:C.buy,fontWeight:600}}>${hwm.toFixed(2)}</div>
                              </div>
                              {(stopType==="fixed"||stopType==="both")&&(
                                <div>
                                  <div style={{fontSize:7,color:C.textDim,marginBottom:3}}>FIXED STOP</div>
                                  <div style={{color:C.stop,fontWeight:600}}>${(entry*(1-fixedStopPct/100)).toFixed(2)}</div>
                                </div>
                              )}
                              {(stopType==="trailing"||stopType==="both")&&(
                                <div>
                                  <div style={{fontSize:7,color:C.textDim,marginBottom:3}}>TRAIL STOP</div>
                                  <div style={{color:C.stop,fontWeight:600}}>${(hwm*(1-trailingStopPct/100)).toFixed(2)}</div>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    {/* Trade params */}
                    {sd.analysis.action!=="hold"&&(
                      <div style={{padding:16,background:C.panel,borderRadius:6,border:`1px solid ${C.border}`}}>
                        <div style={{fontSize:7,color:C.textDim,letterSpacing:5,marginBottom:14}}>TRADE PARAMETERS</div>
                        <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:14,marginBottom:16}}>
                          {[
                            {l:"ACTION",   v:sd.analysis.action.toUpperCase(),c:sigColor(sd.analysis.action)},
                            {l:"QUANTITY", v:`${Math.min(sd.analysis.quantity||1,maxQty)} shares`},
                            {l:"EST. COST",v:`$${((sd.price||0)*Math.min(sd.analysis.quantity||1,maxQty)).toFixed(2)}`},
                          ].map(x=>(
                            <div key={x.l}>
                              <div style={{fontSize:7,color:C.textDim,letterSpacing:2,marginBottom:5}}>{x.l}</div>
                              <div style={{fontSize:14,color:x.c||C.textBri,fontWeight:600}}>{x.v}</div>
                            </div>
                          ))}
                        </div>
                        {!botOn?(
                          <button onClick={()=>execOrder(selected,sd.analysis.action,Math.min(sd.analysis.quantity||1,maxQty))}
                            style={{width:"100%",background:sigColor(sd.analysis.action),color:"#000",border:"none",padding:"11px 0",borderRadius:4,cursor:"pointer",fontSize:11,fontWeight:700,letterSpacing:4}}>
                            EXECUTE {sd.analysis.action.toUpperCase()} ORDER
                          </button>
                        ):(
                          <div className="blink" style={{textAlign:"center",fontSize:10,color:C.buy}}>
                            ● BOT WILL AUTO-EXECUTE ABOVE {(minConf*100).toFixed(0)}% CONFIDENCE
                          </div>
                        )}
                      </div>
                    )}

                    <div style={{display:"flex",gap:10}}>
                      <button onClick={()=>analyzeSymbol(selected)}
                        style={{flex:1,background:"transparent",border:`1px solid ${C.borderHi}`,color:C.textDim,padding:"8px 0",borderRadius:4,cursor:"pointer",fontSize:9,letterSpacing:3}}>
                        ↻ RE-ANALYZE
                      </button>
                      <div style={{fontSize:8,color:C.textDim,display:"flex",alignItems:"center",marginLeft:8}}>
                        Updated: {sd.updatedAt?.toLocaleTimeString()}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ── MANUAL TAB ── */}
            {tab==="manual"&&(
              <div className="fadeUp" style={{maxWidth:420}}>
                <div style={{fontSize:8,color:C.textDim,letterSpacing:4,marginBottom:18}}>MANUAL ORDER — {selected}</div>
                <div style={{padding:18,background:C.panel,borderRadius:6,border:`1px solid ${C.border}`,marginBottom:14}}>
                  <div style={{fontSize:8,color:C.textDim,letterSpacing:3,marginBottom:14}}>ORDER SIZE</div>
                  <input type="number" value={manQty} min={1} max={500}
                    onChange={e=>setManQty(Math.max(1,parseInt(e.target.value)||1))}
                    style={{width:"100%",background:C.bg,border:`1px solid ${C.border}`,color:C.textBri,fontSize:22,padding:"12px 14px",borderRadius:4,outline:"none",textAlign:"center",marginBottom:14}}
                    onFocus={e=>e.target.style.borderColor=C.accent}
                    onBlur={e=>e.target.style.borderColor=C.border}
                  />
                  {sd&&(
                    <div style={{display:"flex",justifyContent:"space-between",fontSize:10,color:C.textDim,marginBottom:16,padding:"8px 12px",background:C.bg,borderRadius:4}}>
                      <span>LAST PRICE <span style={{color:C.textBri}}>${fmt(sd.price)}</span></span>
                      <span>TOTAL <span style={{color:C.textBri}}>${((sd.price||0)*manQty).toFixed(2)}</span></span>
                    </div>
                  )}
                  <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
                    <button onClick={()=>execOrder(selected,"buy",manQty)}
                      style={{padding:"13px 0",background:C.buyGlow,border:`1px solid ${C.buy}`,color:C.buy,borderRadius:4,cursor:"pointer",fontSize:13,fontWeight:700,letterSpacing:3}}>
                      ▲ BUY
                    </button>
                    <button onClick={()=>execOrder(selected,"sell",manQty)}
                      style={{padding:"13px 0",background:C.sellGlow,border:`1px solid ${C.sell}`,color:C.sell,borderRadius:4,cursor:"pointer",fontSize:13,fontWeight:700,letterSpacing:3}}>
                      ▼ SELL
                    </button>
                  </div>
                </div>
                <div style={{padding:12,background:C.bg,borderRadius:4,border:`1px solid ${C.border}`,fontSize:9,color:C.textDim,lineHeight:2.0,marginBottom:14}}>
                  ⚠️  Market orders execute at next available price<br/>
                  🕘  NYSE hours: 9:30 AM – 4:00 PM ET (Mon–Fri)<br/>
                  📋  All trades are paper (simulated) money
                </div>
                {positions.length>0&&(
                  <>
                    <div style={{fontSize:8,color:C.textDim,letterSpacing:4,marginBottom:10}}>OPEN POSITIONS — QUICK CLOSE</div>
                    {positions.map(pos=>{
                      const pnl=parseFloat(pos.unrealized_pl);
                      return (
                        <div key={pos.symbol} style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"9px 12px",background:C.panel,borderRadius:4,border:`1px solid ${C.border}`,marginBottom:7}}>
                          <div>
                            <div style={{fontSize:13,color:C.textBri,fontWeight:600}}>{pos.symbol}</div>
                            <div style={{fontSize:9,color:C.textDim}}>{pos.qty} shares @ ${parseFloat(pos.avg_entry_price).toFixed(2)}</div>
                          </div>
                          <div style={{textAlign:"right",marginRight:10}}>
                            <div style={{fontSize:12,color:pnl>=0?C.buy:C.sell}}>{pnl>=0?"+":""}${pnl.toFixed(2)}</div>
                            <div style={{fontSize:9,color:C.textDim}}>{(parseFloat(pos.unrealized_plpc)*100).toFixed(2)}%</div>
                          </div>
                          <button onClick={()=>execOrder(pos.symbol,"sell",Math.abs(parseInt(pos.qty)||1))}
                            style={{background:C.sellGlow,border:`1px solid ${C.sell}55`,color:C.sell,fontSize:9,padding:"5px 10px",borderRadius:3,cursor:"pointer",letterSpacing:2}}>
                            CLOSE
                          </button>
                        </div>
                      );
                    })}
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* ── RIGHT: Positions + Trade Log ── */}
        <div style={{width:260,background:C.surface,borderLeft:`1px solid ${C.border}`,display:"flex",flexDirection:"column",flexShrink:0,boxShadow:"-2px 0 8px rgba(79,110,247,0.05)"}}>
          <div style={{flexShrink:0}}>
            <div style={{padding:"9px 12px",borderBottom:`1px solid ${C.border}`,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <div style={{fontSize:7,color:C.textDim,letterSpacing:4}}>OPEN POSITIONS</div>
              <div style={{fontSize:10,color:C.accent,fontWeight:600}}>{positions.length}</div>
            </div>
            <div style={{maxHeight:230,overflowY:"auto"}}>
              {positions.length===0 ? (
                <div style={{padding:"16px 12px",fontSize:10,color:C.textDim,textAlign:"center"}}>No open positions</div>
              ) : positions.map(pos=>{
                const pnl=parseFloat(pos.unrealized_pl||0);
                const pnlPct=parseFloat(pos.unrealized_plpc||0)*100;
                const pos_=pnl>=0;
                const hwm = highWaterRef.current[pos.symbol];
                const curr = parseFloat(pos.current_price||0);
                const entry = parseFloat(pos.avg_entry_price||0);
                const stopPrice = stopEnabled && (stopType==="fixed"||stopType==="both") ? entry*(1-fixedStopPct/100) : null;
                const trailPrice = stopEnabled && hwm && (stopType==="trailing"||stopType==="both") ? hwm*(1-trailingStopPct/100) : null;
                return (
                  <div key={pos.symbol} style={{padding:"10px 12px",borderBottom:`1px solid ${C.border}`}}>
                    <div style={{display:"flex",justifyContent:"space-between",marginBottom:3}}>
                      <span style={{color:C.textBri,fontWeight:600,fontSize:12}}>{pos.symbol}</span>
                      <span style={{color:pos_?C.buy:C.sell,fontSize:12,fontWeight:600}}>{pos_?"+":""}{pnlPct.toFixed(2)}%</span>
                    </div>
                    <div style={{display:"flex",justifyContent:"space-between",fontSize:9,color:C.textDim,marginBottom:3}}>
                      <span>{pos.qty} @ ${entry.toFixed(2)}</span>
                      <span style={{color:pos_?C.buy:C.sell}}>{pos_?"+":""}${pnl.toFixed(2)}</span>
                    </div>
                    <div style={{display:"flex",justifyContent:"space-between",fontSize:8,color:C.textDim,marginBottom:stopEnabled?5:7}}>
                      <span>Mkt ${curr.toFixed(2)}</span>
                      <span>Val ${parseFloat(pos.market_value||0).toFixed(2)}</span>
                    </div>
                    {stopEnabled && (stopPrice||trailPrice) && (
                      <div style={{fontSize:7,color:C.stop,marginBottom:6,padding:"3px 6px",background:C.stopGlow,borderRadius:2}}>
                        🛑 {stopPrice?`Fixed $${stopPrice.toFixed(2)}`:""}
                        {stopPrice&&trailPrice?" · ":""}
                        {trailPrice?`Trail $${trailPrice.toFixed(2)}`:""}
                      </div>
                    )}
                    <button onClick={()=>execOrder(pos.symbol,"sell",Math.abs(parseInt(pos.qty)||1))}
                      style={{width:"100%",background:"transparent",border:`1px solid ${C.sell}44`,color:C.sell,fontSize:8,padding:"4px 0",borderRadius:2,cursor:"pointer",letterSpacing:2}}>
                      CLOSE POSITION
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Trade Log */}
          <div style={{flex:1,display:"flex",flexDirection:"column",overflow:"hidden",borderTop:`1px solid ${C.border}`}}>
            <div style={{padding:"9px 12px",borderBottom:`1px solid ${C.border}`,display:"flex",justifyContent:"space-between",alignItems:"center",flexShrink:0}}>
              <div style={{fontSize:7,color:C.textDim,letterSpacing:4}}>TRADE LOG</div>
              <div style={{fontSize:9,color:C.textDim}}>{tradeLog.length} orders</div>
            </div>
            <div style={{flex:1,overflowY:"auto"}}>
              {tradeLog.length===0 ? (
                <div style={{padding:"16px 12px",fontSize:10,color:C.textDim,textAlign:"center"}}>No trades placed yet</div>
              ) : tradeLog.map(t=>(
                <div key={t.id} className="fadeUp" style={{padding:"9px 12px",borderBottom:`1px solid ${C.border}`}}>
                  <div style={{display:"flex",justifyContent:"space-between",marginBottom:2}}>
                    <span style={{color:t.tag==="STOP"?C.stop:t.action==="buy"?C.buy:C.sell,fontSize:10,fontWeight:600}}>
                      {t.tag==="STOP"?"🛑 ":""}{t.action.toUpperCase()} {t.sym}
                    </span>
                    <span style={{fontSize:8,color:C.textDim}}>{t.time}</span>
                  </div>
                  <div style={{fontSize:9,color:C.text,marginBottom:2}}>
                    {t.qty} shares @ ${t.price?.toFixed(2)}
                    {t.tag&&<span style={{marginLeft:6,padding:"1px 4px",borderRadius:2,fontSize:7,background:t.tag==="STOP"?C.stopGlow:t.tag==="BOT"?C.buyGlow:C.accentDim,color:t.tag==="STOP"?C.stop:t.tag==="BOT"?C.buy:C.accent}}>{t.tag}</span>}
                  </div>
                  <div style={{fontSize:8,color:t.status?.includes("✓")?C.buy:C.sell}}>
                    {t.status} {t.orderId?`#${t.orderId}`:""}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div style={{padding:"7px 12px",borderTop:`1px solid ${C.border}`,fontSize:7,color:C.textDim,display:"flex",justifyContent:"space-between",flexShrink:0}}>
            <span>PAPER ONLY</span>
            <div style={{display:"flex",gap:8}}>
              {stopEnabled && <span style={{color:C.stop}}>🛑</span>}
              {tgEnabled && <span style={{color:C.accent}}>✈️</span>}
              <span style={{color:botOn?C.buy:C.textDim}}>{botOn?"● BOT":"○ OFF"}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
