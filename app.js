/* =========================================================
   DEBUG_START_SITEP
   REMOVE THIS ENTIRE BLOCK IN CLEANUP
   ========================================================= */
const SITEP_DEBUG = false;

function sitepDebug(label, data){
    if(!SITEP_DEBUG) return;
    console.groupCollapsed("%c[SITEP DEBUG] " + label,
        "background:#405448;color:#fff;padding:2px 6px;border-radius:4px;font-weight:700;");
    if(arguments.length > 1) console.log(data);
    console.groupEnd();
}

function sitepDebugTable(label, data){
    if(!SITEP_DEBUG) return;
    console.groupCollapsed("%c[SITEP DEBUG] " + label,
        "background:#65796c;color:#fff;padding:2px 6px;border-radius:4px;font-weight:700;");
    if(Array.isArray(data)) console.table(data);
    else console.log(data);
    console.groupEnd();
}
/* =========================================================
   DEBUG_END_SITEP
   ========================================================= */


/* =========================================================
   INITIAL DATA
   ========================================================= */

const APP_QS = new URLSearchParams(location.search);
let APP_VERSION = "2026.12.17-r2";
let DATA_NAMES_SCHEMA_COVERAGE = "941/941";
const DEFAULT_API_BASE = location.protocol === "file:" ? "http://localhost:8080" : location.origin;
const API_BASE = (APP_QS.get("api") || DEFAULT_API_BASE).replace(/\/+$/, "");
const apiUrl = path => API_BASE + (path.startsWith("/") ? path : "/" + path);
const backendUrl = path => {
    if(/^https?:\/\//i.test(path)) return path;
    return apiUrl(path);
};

async function fetchAppVersion(){
    try{
        const response=await fetch(apiUrl("/health"),{cache:"no-store"});
        if(!response.ok)return;
        const body=await response.json();
        if(body?.version)APP_VERSION=String(body.version);
        const rows=Number(body?.schema?.sourceRows);
        if(Number.isFinite(rows)&&rows>0)DATA_NAMES_SCHEMA_COVERAGE=`${rows}/${rows}`;
    }catch{}
}

function apiBodyError(body){
    if(!body || typeof body!=="object") return "";

    const explicitFailure =
        body.success === false ||
        body.ok === false ||
        String(body.status || "").toLowerCase() === "error";

    const errorValue =
        body.error ??
        body.errors ??
        body.payload?.error ??
        body.data?.error;

    if(!explicitFailure && !errorValue) return "";
    if(typeof errorValue === "string") return errorValue;
    if(errorValue && typeof errorValue.message === "string") return errorValue.message;
    if(typeof body.message === "string") return body.message;
    return "Origami returned an error response";
}

let SITES = [];
const SITE_LIST_CACHE_KEY = "siteP.sites.v1";

function cacheSites(sites){
    try{
        sessionStorage.setItem(
            SITE_LIST_CACHE_KEY,
            JSON.stringify({savedAt:Date.now(),sites})
        );
    }catch(error){
        console.warn("[siteP] site list cache write failed",error);
    }
}

function cachedSites(){
    try{
        const snapshot=JSON.parse(sessionStorage.getItem(SITE_LIST_CACHE_KEY)||"null");
        return Array.isArray(snapshot?.sites)?snapshot.sites:[];
    }catch(error){
        console.warn("[siteP] site list cache read failed",error);
        return [];
    }
}

async function fetchInitialSites(){
    const response = await fetch(apiUrl("/api/sites"), {cache:"no-store"});
    if(!response.ok) throw new Error("initial sites HTTP " + response.status);
    const data = await response.json();
    const bodyError = apiBodyError(data);
    if(bodyError) throw new Error(bodyError);
    const sites = data?.sites || data?.payload?.sites || data?.payload || data?.data || data;
    SITES = Array.isArray(sites) ? sites : [];
    cacheSites(SITES);
    return SITES;
}


/* =========================================================
   ENTITY CONFIG
   ========================================================= */

/*
    IDs שאנחנו כבר יודעים מהמידע שעבדנו עליו:

    מבנים      e_82
    קומות      e_83
    חדרים      e_88
    ביקורות    e_123
    טיפולים    e_117

    הכנס כאן רק את שני ה-DATA_NAME שחסרים לנו:
    inventory / issues.
*/

const ENTITY_CONFIG = {

    buildings:{
        entity:"e_82",
        siteField:"fld_1934"
    },

    floors:{
        entity:"e_83",
        siteField:"fld_1827"
    },

    rooms:{
        entity:"e_88",
        siteField:"fld_1198"
    },

    inventory:{
        entity:"inventory",
        siteField:"fld_1118.instance_id"
    },

    issues:{
        entity:"issues",
        siteField:"fld_1766"
    },

    reviews:{
        entity:"e_123",
        siteField:"fld_1941"
    },

    treatments:{
        entity:"e_117",
        siteField:"fld_1814"
    },

    contracts:{
        entity:"e_84",
        siteField:"fld_1178"
    }

};


/* =========================================================
   STATE
   ========================================================= */

const state = {

    sites:
        Array.isArray(SITES)
            ? SITES
            : [],

    screen:"sites",

    site:null,

    building:null,

    floor:null,

    room:null,

    inventoryItem:null,

    openCommand:null,

    siteImageFailedKey:"",

    mapLayer:"all",

    mapZoom:1,

    siteLayout:{
        siteId:"",
        positions:{},
        systemPositions:{},
        status:"idle",
        updatedAt:null,
        error:""
    },

    filters:{
        search:"",
        pikud:""
    },

    sourceStatus:{
        buildings:"idle",
        floors:"idle",
        rooms:"idle",
        inventory:"idle",
        issues:"idle",
        reviews:"idle",
        treatments:"idle",
        contracts:"idle"
    }

};


const siteCache =
    new Map();


/* =========================================================
   HELPERS
   ========================================================= */

function esc(value){

    return String(value ?? "")
        .replace(/&/g,"&amp;")
        .replace(/</g,"&lt;")
        .replace(/>/g,"&gt;")
        .replace(/"/g,"&quot;")
        .replace(/'/g,"&#039;");

}


function arr(value){

    return Array.isArray(value)
        ? value
        : [];

}


function normalize(value){

    return String(value ?? "")
        .trim()
        .toLowerCase();

}


function unique(values){

    return [
        ...new Set(
            values.filter(Boolean)
        )
    ].sort(
        (a,b)=>
            String(a)
                .localeCompare(
                    String(b),
                    "he"
                )
    );

}


function getCache(){

    if(!state.site)
        return null;


    if(
        !siteCache.has(
            state.site.id
        )
    ){

        siteCache.set(
            state.site.id,
            {
                buildings:null,
                floors:null,
                rooms:null,
                inventory:null,
                issues:null,
                reviews:null,
                treatments:null
            }
        );

    }


    return siteCache.get(
        state.site.id
    );

}


/* =========================================================
   ORIGAMI FILTER
   ========================================================= */

/*
    filters עוברים AS-IS ל-Node-RED,
    ומשם ל-filter ב-Origami Body.
*/

function siteFilter(source, siteId){

    const config =
        ENTITY_CONFIG[source];

    if(
        !config ||
        !config.siteField ||
        !siteId
    ){
        return [];
    }

    return [
        [
            config.siteField,
            "=",
            String(siteId)
        ]
    ];
}


/* Legacy loader kept only for backwards compatibility with old snapshots.
   New calls use the paginated loader below and never send entity/filter rules. */

async function fetchSourceLegacy(
    source,
    skip=0,
    count=500
){

    const config =
        ENTITY_CONFIG[source];


    if(!config)
        return [];


    if(
        !config.entity ||
        config.entity.startsWith(
            "REPLACE_"
        )
    ){

        console.warn(
            "Missing entity:",
            source
        );

        return [];

    }


    const requestBody = {
        source: source,
        siteId: String(state.site?.id||""),
        skip: skip,
        count: count
    };


    /* DEBUG_START_SITEP */
    sitepDebug("REQUEST " + source, requestBody);
    /* DEBUG_END_SITEP */


    const response =
        await fetch(
            apiUrl("/api/sites/getMore"),
            {
                method:"POST",

                credentials:"same-origin",

                headers:{
                    "Content-Type":
                        "application/json"
                },

                body:
                    JSON.stringify(
                        requestBody
                    )
            }
        );


    if(!response.ok){

        const errorText =
            await response.text();


        /* DEBUG_START_SITEP */
        console.error("[SITEP DEBUG] ERROR " + source, {
            status: response.status,
            body: errorText,
            request: requestBody
        });
        /* DEBUG_END_SITEP */


        throw new Error(
            "Failed loading " +
            source +
            " (" +
            response.status +
            ")"
        );

    }


    const rawText =
        await response.text();


    /*
        A successful empty response means:
        this site has 0 records for this source.
        It is NOT an error.
    */
    if(
        !rawText ||
        !rawText.trim()
    ){

        /* DEBUG_START_SITEP */
        sitepDebug("EMPTY RESPONSE " + source, {
            source: source,
            status: response.status,
            request: requestBody
        });
        sitepDebugTable(
            "TABLE " + source + " (0)",
            []
        );
        /* DEBUG_END_SITEP */

        return [];

    }


    let data;

    try{

        data =
            JSON.parse(
                rawText
            );

    }catch(error){

        /* DEBUG_START_SITEP */
        console.error(
            "[SITEP DEBUG] INVALID JSON " + source,
            {
                status: response.status,
                body: rawText,
                request: requestBody,
                error: error
            }
        );
        /* DEBUG_END_SITEP */

        throw error;

    }


    /* DEBUG_START_SITEP */
    sitepDebug("RESPONSE " + source, {
        source: source,
        count: Array.isArray(data) ? data.length : null,
        response: data
    });
    if(Array.isArray(data)){
        sitepDebugTable("TABLE " + source + " (" + data.length + ")", data.slice(0,50));
    }
    /* DEBUG_END_SITEP */


    return Array.isArray(data)
        ? data
        : [];

}


/* =========================================================
   LOAD SITE SOURCE
   ========================================================= */

async function loadSiteSource(
    source
){

    const cache =
        getCache();


    if(
        cache[source] !== null &&
        state.sourceStatus[source] ===
        "loaded"
    ){

        state.sourceStatus[source] =
            "loaded";

        state.sourceProgress ||= {};
        state.sourceProgress[source] = {
            loaded: arr(cache[source]).length,
            total: state.sourceProgress[source]?.total ?? arr(cache[source]).length
        };

        if(["buildings","floors","rooms","inventory"].includes(source)){
            saveStructureCache();
        }

        safeRenderSiteDashboard("cache "+source);

        return cache[source];

    }


    state.sourceStatus[source] =
        "loading";

    const existingRows =
        arr(cache[source]);

    safeRenderSiteDashboard("loading "+source);


    try{

        state.sourceProgress ||= {};
        state.sourceProgress[source] = {
            loaded:existingRows.length,
            total:state.sourceProgress[source]?.total ?? null
        };

        const loadedRows =
            await fetchSource(
                source,
                existingRows.length,
                SITEP_DEFAULT_PAGE_SIZE,
                progress => {
                    cache[source] = [
                        ...existingRows,
                        ...progress.rows
                    ];
                    state.sourceProgress[source] = {
                        loaded: cache[source].length,
                        total: progress.total
                    };
                    persistSiteCache();
                    safeRenderSiteDashboard("progress "+source);
                }
            );

        cache[source] = [
            ...existingRows,
            ...loadedRows
        ];

        state.sourceStatus[source] =
            "loaded";

        if(["buildings","floors","rooms","inventory"].includes(source)){
            saveStructureCache();
        }

        persistSiteCache();

        safeRenderSiteDashboard("loaded "+source);


        requestAnimationFrame(
            () => {

                const card =
                    document.querySelector(
                        '[data-source-card="' +
                        source +
                        '"]'
                    );


                if(card){

                    card.classList.add(
                        "just-loaded"
                    );


                    setTimeout(
                        () =>
                            card.classList.remove(
                                "just-loaded"
                            ),
                        850
                    );

                }

            }
        );


        return cache[source];

    }catch(error){

        state.sourceStatus[source] =
            "error";

        persistSiteCache();

        safeRenderSiteDashboard("loaded "+source);


        throw error;

    }

}


/* =========================================================
   CORE SITE LOAD
   ========================================================= */

async function loadCoreSite(){

    /* DEBUG_START_SITEP */
    sitepDebug("OPEN SITE", {
        site: state.site,
        cacheBeforeLoad: getCache()
    });
    /* DEBUG_END_SITEP */


    const sources = [
        "buildings",
        "floors",
        "rooms",
        "inventory",
        "issues",
        "reviews",
        "treatments"
    ];


    sources.forEach(
        source => {

            loadSiteSource(
                source
            ).catch(
                error => {

                    /* DEBUG_START_SITEP */
                    console.error(
                        "[SITEP DEBUG] CARD LOAD ERROR " +
                        source,
                        error
                    );
                    /* DEBUG_END_SITEP */

                }
            );

        }
    );

}


/* =========================================================
   HEADER
   ========================================================= */

function renderHeader(){

    return `

        <header class="topbar">

            <div class="brand">

                <div class="logo simply-logo-wordmark">

                    <img src="simply-logo.jpeg" alt="Simply+">

                </div>


                <div>

                    <div class="eyebrow">
                        מרחב בינוי
                    </div>

                    <h1 class="main-title">

                        ${
                            state.site
                                ? esc(state.site.name)
                                : "מרחב המחנות"
                        }

                    </h1>

                </div>

            </div>


            <div class="header-meta">

                <div class="refresh-actions">
                    <button type="button" class="cache-refresh-btn" id="refreshDataBtn" title="טעינת הנתונים מחדש">
                        <span class="refresh-spin" aria-hidden="true">↻</span>
                        <span>רענן נתונים</span>
                    </button>
                    <button type="button" class="cache-settings-btn" id="refreshSettingsBtn" aria-label="אפשרויות רענון · גרסה ${esc(APP_VERSION)}" aria-expanded="false" title="אפשרויות רענון · גרסה ${esc(APP_VERSION)}">
                        ${pulseFactIcon("settings")}
                    </button>
                    <div class="refresh-menu" id="refreshMenu" hidden>
                        <div class="refresh-version-card">
                            <span>גרסת מערכת</span>
                            <strong dir="ltr">${esc(APP_VERSION)}</strong>
                            <small dir="ltr">Data Names ${esc(DATA_NAMES_SCHEMA_COVERAGE)}</small>
                        </div>
                        <button type="button" data-refresh-action="reload">
                            <strong>רענון נתונים</strong>
                            <span>טעינה מחדש מהשרת</span>
                        </button>
                        <button type="button" data-refresh-action="clear">
                            <strong>ניקוי מטמון ורענון</strong>
                            <span>מנקה נתונים מקומיים וטוען גרסה עדכנית</span>
                        </button>
                        <small id="lastRefreshText"></small>
                    </div>
                </div>

                ${
                    state.site
                        ? `

                            ${
                                state.site.pikudName
                                    ? `
                                        <span class="header-chip">
                                            ${esc(
                                                state.site.pikudName
                                            )}
                                        </span>
                                    `
                                    : ""
                            }

                            ${
                                state.site.mk
                                    ? `
                                        <span class="header-chip">
                                            מק ${esc(
                                                state.site.mk
                                            )}
                                        </span>
                                    `
                                    : ""
                            }

                        `
                        : `

                            <span class="header-chip">
                                ${state.sites.length}
                                מחנות
                            </span>

                        `
                }

            </div>

        </header>

    `;

}


/* =========================================================
   COMMAND SCREEN
   ========================================================= */

function renderSites(){

    ensureBrandFloatLayer();

    state.screen =
        "sites";

    state.site =
        null;

    state.siteImageFailedKey="";
    state.mapLayer="all";
    state.mapZoom=1;


    const pikuds =
        unique(
            state.sites.map(
                site =>
                    site.pikudName
            )
        );


    document
        .getElementById("view")
        .innerHTML = `

            ${renderHeader()}

            <section class="sites-intro">
                <div class="sites-intro-copy">
                    <div class="sites-intro-kicker">תמונת מצב מרחבית</div>
                    <h2>כל האתרים במקום אחד</h2>
                    <p>בחר פיקוד, אתר או מחנה כדי לעבור ישירות לכרטיס האתר ולנתוני הביצוע.</p>
                </div>
                <div class="sites-intro-art" aria-hidden="true">
                    <svg viewBox="0 0 360 150" preserveAspectRatio="xMidYMid meet">
                        <g fill="none" stroke="#75b6cc" stroke-width="1.4" stroke-linejoin="round">
                            <path d="M36 102 82 78l45 22-46 25z" fill="#fff"/>
                            <path d="M81 125v-48l46 23v45z" fill="#eef8fb"/>
                            <path d="M127 100v45l-46 20v-40z" fill="#e2f2f7"/>
                            <path d="M150 91 204 63l54 27-55 30z" fill="#fff"/>
                            <path d="M203 120V63l55 27v55z" fill="#eef8fb"/>
                            <path d="M258 90v55l-55 24v-49z" fill="#e2f2f7"/>
                            <path d="M272 108 307 90l31 16-35 19z" fill="#fff"/>
                            <path d="M303 125V90l35 16v35z" fill="#eef8fb"/>
                        </g>
                        <g fill="#8fd0df" opacity=".75">
                            <rect x="92" y="105" width="9" height="8"/><rect x="106" y="112" width="9" height="8"/>
                            <rect x="217" y="92" width="11" height="10"/><rect x="235" y="100" width="11" height="10"/>
                        </g>
                        <g stroke="#2388b3" stroke-width="2" fill="none">
                            <path d="M180 65V30m0 9h18m-18 0-10 10"/><path d="M319 93V64m0 7h13"/>
                        </g>
                        <circle cx="286" cy="70" r="7" fill="#31a58d"/>
                        <circle cx="58" cy="62" r="5" fill="#d77cbb"/>
                        <path d="M10 137c80-24 151-4 214-17 55-11 94-3 132 12" fill="none" stroke="#c9e4ec" stroke-width="10" opacity=".65"/>
                    </svg>
                </div>
            </section>

            <section class="search-desk sites-search">

                <input
                    id="siteSearch"
                    class="control"
                    placeholder="
                        חיפוש מחנה, מק,
                        אוגדה או אזור
                    "
                    value="${esc(
                        state.filters.search
                    )}">


                <select
                    id="pikudFilter"
                    class="control">

                    <option value="">
                        כל הפיקודים
                    </option>

                    ${
                        pikuds.map(
                            value => `

                                <option
                                    value="${esc(value)}"
                                    ${
                                        value===
                                        state.filters.pikud
                                            ? "selected"
                                            : ""
                                    }>

                                    ${esc(value)}

                                </option>

                            `
                        ).join("")
                    }

                </select>


                <button
                    id="clearFilters"
                    class="clear">

                    איפוס

                </button>

            </section>


            <section
                id="commands"
                class="commands">
            </section>

        `;


    bindSiteFilters();

    renderCommands();

}


/* =========================================================
   COMMAND DATA
   ========================================================= */

function filteredSites(){

    const search =
        normalize(
            state.filters.search
        );


    return state.sites.filter(
        site => {

            if(
                state.filters.pikud &&
                site.pikudName !==
                state.filters.pikud
            ){

                return false;

            }


            if(search){

                const haystack =
                    normalize(
                        [
                            site.name,
                            site.mk,
                            site.pikudName,
                            site.ugdaName,
                            site.areaName,
                            site.type,
                            site.character
                        ].join(" ")
                    );


                if(
                    !haystack.includes(
                        search
                    )
                ){

                    return false;

                }

            }


            return true;

        }
    );

}


function commandGroups(){

    const groups =
        new Map();


    filteredSites()
        .forEach(
            site => {

                const command =
                    site.pikudName ||
                    "ללא פיקוד";


                if(
                    !groups.has(
                        command
                    )
                ){

                    groups.set(
                        command,
                        []
                    );

                }


                groups
                    .get(command)
                    .push(site);

            }
        );


    return Array
        .from(
            groups.entries()
        )
        .map(
            ([name,sites]) => ({
                name,
                sites
            })
        )
        .sort(
            (a,b) => {

                if(
                    a.name==="ללא פיקוד"
                )
                    return 1;

                if(
                    b.name==="ללא פיקוד"
                )
                    return -1;


                return a.name
                    .localeCompare(
                        b.name,
                        "he"
                    );

            }
        );

}

function divisionGroups(sites){
    const groups=new Map();
    arr(sites).forEach(site=>{
        const division=String(site.ugdaName||"ללא אוגדה").trim()||"ללא אוגדה";
        if(!groups.has(division))groups.set(division,[]);
        groups.get(division).push(site);
    });
    return [...groups.entries()]
        .map(([name,divisionSites])=>({
            name,
            sites:divisionSites.sort((a,b)=>String(a.name||"").localeCompare(String(b.name||""),"he"))
        }))
        .sort((a,b)=>{
            if(a.name==="ללא אוגדה")return 1;
            if(b.name==="ללא אוגדה")return -1;
            return a.name.localeCompare(b.name,"he");
        });
}


/* =========================================================
   COMMAND RENDER
   ========================================================= */

let ASSETS = {};
let assetsLoadPromise = null;

async function loadAssets(){
    if(assetsLoadPromise) return assetsLoadPromise;
    assetsLoadPromise = fetch(apiUrl("/assets"), {cache:"no-store"})
        .then(r => {
            if(!r.ok) throw new Error("assets metadata HTTP " + r.status);
            return r.json();
        })
        .then(data => {
            /* /assets may return the map directly or wrapped in payload/data. */
            const map = data?.assets || data?.payload?.assets || data?.payload || data?.data || data;
            ASSETS = map && typeof map === "object" && !Array.isArray(map) ? map : {};
            console.log("[siteP] asset metadata loaded", ASSETS);
            return ASSETS;
        })
        .catch(err => {
            console.warn("[siteP] assets metadata unavailable", err);
            ASSETS = {};
            return ASSETS;
        });
    return assetsLoadPromise;
}

function commandMotifSvg(index){
    /*
      One same-origin metadata request to /assets returns TYPE -> asset URL.
      Do not call Origami's file endpoint directly from the browser.
    */
    const keys = [
        "command_north",
        "command_center",
        "command_south",
        "command_homefront",
        "command_depth",
        "command_tech"
    ];

    const key = keys[Math.abs(Number(index) || 0) % keys.length];
    const raw = ASSETS[key];

    const src = resolvedAssetUrl(raw);
    if(!src) return `<span class="command-motif-img command-motif-placeholder" aria-hidden="true"></span>`;

    return `<img
        class="command-motif-img"
        src="${esc(src)}"
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
    >`;
}

/* /assets may expose either a ready proxy URL or only Origami's file_id. */
function resolvedAssetUrl(value){
    if(!value)return "";
    if(typeof value === "object"){
        const fileId=value.file_id||value.fileId||value.id||"";
        if(/^[a-f0-9]{24}$/i.test(String(fileId).trim()))
            return apiUrl("/assets/file/")+encodeURIComponent(String(fileId).trim());
        value=value.url||value.file_url||value.fileUrl||value.location||"";
    }
    value=String(value||"").trim();
    if(!value)return "";
    if(/^[a-f0-9]{24}$/i.test(value))return apiUrl("/assets/file/")+encodeURIComponent(value);
    const pathId=value.match(/(?:^|\/)([a-f0-9]{24})(?:[?#].*)?$/i);
    if(pathId)return apiUrl("/assets/file/")+encodeURIComponent(pathId[1]);
    const queryId=value.match(/[?&]f=([a-f0-9]{24})(?:&|$)/i);
    if(queryId)return apiUrl("/assets/file/")+encodeURIComponent(queryId[1]);
    if(/^https?:\/\//i.test(value))return value;
    if(value.startsWith("/"))return backendUrl(value);
    console.warn("[siteP] rejected unresolved asset value",value);
    return "";
}

function firstAssetUrl(keys){
    for(const key of keys){
        const src=resolvedAssetUrl(ASSETS[key]);
        if(src)return src;
    }
    return "";
}

function renderCommands(){

    const container=document.getElementById("commands");
    if(!container)return;

    const groups=commandGroups();
    const searching=normalize(state.filters.search)!=="";

    if(!groups.length){
        container.innerHTML=`<div class="empty" style="grid-column:1/-1">לא נמצאו מחנות התואמים לחיפוש</div>`;
        return;
    }

    let activeName=state.openCommand;
    if(searching && !groups.some(g=>g.name===activeName))activeName=groups[0].name;
    const activeGroup=groups.find(g=>g.name===activeName)||null;
    const activeIndex=activeGroup?Math.max(0,groups.findIndex(g=>g.name===activeGroup.name)):0;

    const tiles=groups.map((group,index)=>{
        const open=activeGroup && activeGroup.name===group.name;
        return `
          <article class="command ${open?"open":""}" data-command="${esc(group.name)}">
            <div class="command-head" data-command-toggle="${esc(group.name)}">
              <div class="command-main">
                <div class="command-copy">
                  <div class="command-title">${esc(group.name)}</div>
                  <div class="command-subtitle">${open?"המחנות במרחב הפיקודי":"לחץ להצגת המחנות"}</div>
                </div>
                <div class="command-symbol">${commandMotifSvg(index)}</div>
              </div>
              <div class="command-side">
                <div class="command-number"><strong>${group.sites.length}</strong><span>מחנות</span></div>
                <div class="command-toggle">↓</div>
              </div>
            </div>
          </article>`;
    }).join("");

    const activeDivisions=activeGroup?divisionGroups(activeGroup.sites):[];
    const results=activeGroup?`
      <section class="command-results">
        <div class="command-results-head">
          <div class="command-results-title">
            <span class="command-results-mark">${commandMotifSvg(activeIndex)}</span>
            <span>${esc(activeGroup.name)}<small>${activeGroup.sites.length} מחנות במרחב הפיקודי</small></span>
          </div>
        </div>
        <div class="division-groups">
          ${activeDivisions.map(division=>`
            <section class="division-group">
              <div class="division-group-head">
                <div class="division-group-title"><span class="division-icon">▦</span><span>${esc(division.name)}</span></div>
                <span class="division-count">${division.sites.length} ${division.sites.length===1?"אתר":"אתרים"}</span>
              </div>
              <div class="camp-grid">${division.sites.map(site=>renderCampCard(site)).join("")}</div>
            </section>
          `).join("")}
        </div>
      </section>`:"";

    container.innerHTML=tiles+results;
    bindCommands();
}

/* =========================================================
   CAMP CARD
   ========================================================= */

function renderCampCard(site){

    const total =
        Number(
            site.contractsTotal
        ) || 0;


    const configured =
        Number(
            site.contractsConfigured
        ) || 0;


    const percentage =
        total
            ? Math.round(
                configured /
                total *
                100
            )
            : 0;


    return `

        <article
            class="camp"
            data-site-id="${esc(
                site.id
            )}">


            <div class="camp-arrow">
                ←
            </div>


            <div class="camp-name">

                ${esc(
                    site.name
                )}

            </div>


            <div class="camp-meta">

                ${
                    [
                        site.ugdaName,
                        site.areaName,
                        site.character
                    ]
                    .filter(Boolean)
                    .map(esc)
                    .join(" · ")
                }

            </div>


            <div class="camp-service">

                <div class="service-label">

                    <span>
                        תחומי מענה
                    </span>

                    <span>
                        ${configured}/${total}
                    </span>

                </div>


                <div class="track">

                    <div
                        class="fill"
                        style="
                            width:
                            ${percentage}%
                        ">
                    </div>

                </div>

            </div>

        </article>

    `;

}


/* =========================================================
   COMMAND EVENTS
   ========================================================= */

function bindCommands(){

    document
        .querySelectorAll(
            "[data-command-toggle]"
        )
        .forEach(
            element => {

                element.onclick =
                    () => {

                        const command =
                            element.dataset
                                .commandToggle;


                        if(
                            state.openCommand ===
                            command
                        ){

                            state.openCommand =
                                null;

                        }
                        else{

                            state.openCommand =
                                command;

                        }


                        renderCommands();

                    };

            }
        );


    document
        .querySelectorAll(
            ".camp"
        )
        .forEach(
            card => {

                card.onclick =
                    event => {

                        event.stopPropagation();

                        openSite(
                            card.dataset.siteId
                        );

                    };

            }
        );

}


/* =========================================================
   FILTER EVENTS
   ========================================================= */

function bindSiteFilters(){

    document
        .getElementById(
            "siteSearch"
        )
        .oninput =
            event => {

                state.filters.search =
                    event.target.value;

                renderCommands();

            };


    document
        .getElementById(
            "pikudFilter"
        )
        .onchange =
            event => {

                state.filters.pikud =
                    event.target.value;

                state.openCommand =
                    event.target.value ||
                    null;

                renderCommands();

            };


    document
        .getElementById(
            "clearFilters"
        )
        .onclick =
            () => {

                state.filters = {
                    search:"",
                    pikud:""
                };

                state.openCommand =
                    null;

                renderSites();

            };

}


/* =========================================================
   OPEN SITE
   ========================================================= */

function renderScreen(screen){
    const routes = {
        site:renderSiteDashboard,
        buildings:renderBuildings,
        rooms:renderRooms,
        inventory:renderInventory,
        issues:renderIssues,
        treatments:renderTreatments,
        reviews:renderReviews,
        maintenance:renderMaintenance,
        projects:renderProjects,
        paka:renderPaka,
        budget:renderBudget,
        schedule:renderSiteSchedule
    };

    (routes[screen] || routes.site)();
}

function syncScreenUrl(screen,{replace=false}={}){
    if(!state.site) return;
    const params=new URLSearchParams(location.search);
    params.set("siteId",String(state.site.id||""));
    params.set("siteName",String(state.site.name||""));
    params.set("view",screen||"site");
    const method=replace?"replaceState":"pushState";
    history[method]({siteId:state.site.id,screen},"","index.html?"+params.toString());
}

function navigateScreen(screen,options={}){
    syncScreenUrl(screen,options);
    renderScreen(screen);
}

function showSiteChooser(){
    const params=new URLSearchParams(location.search);
    params.delete("siteId");
    params.delete("siteName");
    params.delete("view");
    history.pushState({screen:"sites"},"","index.html"+(params.toString()?"?"+params.toString():""));
    renderSites();
}

async function openSite(siteId){

    state.site =
        state.sites.find(
            site =>
                String(site.id) ===
                String(siteId)
        );


    if(!state.site)
        return;

    state.siteImageFailedKey="";
    state.mapLayer="all";
    state.mapZoom=1;

    state.siteLayout={
        siteId:String(state.site.id||""),
        positions:{},
        systemPositions:{},
        status:"loading",
        updatedAt:null,
        error:""
    };


    /*
        Open the site immediately.
        No full-screen loader.
        Every card loads independently.
    */
    navigateScreen("site",{replace:true});

    loadSiteLayout(String(state.site.id||""));

    loadCoreSite();

}


/* =========================================================
   NAVIGATION
   ========================================================= */

const SITE_NAV_ITEMS=[
    {id:"site",label:"תמונת מצב",icon:"⌂",source:"site"},
    {id:"buildings",label:"מבנים",icon:"▥",source:"buildings"},
    {id:"rooms",label:"חדרים",icon:"▯",source:"rooms"},
    {id:"inventory",label:"אינוונטר",icon:"◇",source:"inventory",className:"nav-electric"},
    {id:"issues",label:"תקלות",icon:"△",source:"issues"},
    {id:"treatments",label:"טיפולים",icon:"⌁",source:"treatments"},
    {id:"reviews",label:"ביקורות",icon:"▤",source:"reviews"},
    {id:"maintenance",label:"מענה אחזקה",icon:"◫",source:"contracts"},
    {id:"projects",label:"פרויקטים",icon:"▣",source:"projects"},
    {id:"paka",label:"פק״עות",icon:"⚒",source:"paka"},
    {id:"budget",label:"תקציב וביצוע",icon:"₪",source:"budgetDetails"},
    {id:"schedule",label:"לוח זמנים",icon:"↝",source:"schedule"}
];

function renderNavigation(){
    const items=SITE_NAV_ITEMS;


    if(!state.site) return "";
    const available=items.filter(item=>item.id!==state.screen);
    return `
        <nav class="site-nav" aria-label="ניווט בכרטיס האתר">
            <div class="site-nav-context">
                ${state.screen!=="site"?`<button type="button" class="nav nav-context-primary" data-nav-action="site">← חזרה לכרטיס האתר</button>`:""}
                <button type="button" class="nav nav-context-secondary" data-nav-action="sites">בחירת אתר אחר</button>
            </div>
            <div class="site-nav-links">
            ${
                available.map(
                    item => `

                        <button
                            class="
                                nav
                                ${
                                    item.className ||
                                    ""
                                }
                            "
                            data-screen="${item.id}">

                            ${item.label}

                        </button>

                    `
                ).join("")
            }
            </div>
        </nav>
    `;

}


function bindNavigation(){

    document
        .querySelectorAll(
            "[data-screen]"
        )
        .forEach(
            button => {

                button.onclick =
                    () => {

                        const screen =
                            button.dataset.screen;


                        navigateScreen(screen);

                    };

            }
        );

    document.querySelectorAll("[data-nav-action]").forEach(button=>{
        button.onclick=()=>{
            if(button.dataset.navAction==="sites"){
                showSiteChooser();
                return;
            }
            if(button.dataset.navAction==="site") navigateScreen("site");
        };
    });

}


/* =========================================================
   CACHE REFRESH
   ========================================================= */
function clearSitePBrowserCache(){
    try{
        Object.keys(sessionStorage).forEach(key=>{
            if(key.startsWith("siteP.")) sessionStorage.removeItem(key);
        });
        Object.keys(localStorage).forEach(key=>{
            if(key.startsWith("siteP.")) localStorage.removeItem(key);
        });
    }catch(error){
        console.warn("[SITEP] cache clear failed",error);
    }
}
function bindCacheRefresh(){
    const btn=document.getElementById("refreshDataBtn");
    const settings=document.getElementById("refreshSettingsBtn");
    const menu=document.getElementById("refreshMenu");
    const stamp=document.getElementById("lastRefreshText");
    if(!btn)return;

    const markAndReload=clear=>{
        btn.disabled=true;
        btn.classList.add("is-loading");
        btn.querySelector("span:last-child").textContent="טוען מחדש…";
        if(clear) clearSitePBrowserCache();
        try{localStorage.setItem("siteP.lastRefresh",String(Date.now()));}catch(_){ }
        location.reload();
    };

    const last=Number(localStorage.getItem("siteP.lastRefresh")||0);
    if(stamp) stamp.textContent=last
        ? "רענון אחרון: "+new Date(last).toLocaleString("he-IL",{dateStyle:"short",timeStyle:"short"})
        : "טרם בוצע רענון ידני";

    btn.onclick=()=>markAndReload(false);
    if(settings&&menu){
        settings.onclick=event=>{
            event.stopPropagation();
            const willOpen=menu.hidden;
            menu.hidden=!willOpen;
            settings.setAttribute("aria-expanded",String(willOpen));
        };
        menu.querySelectorAll("[data-refresh-action]").forEach(action=>{
            action.onclick=()=>markAndReload(action.dataset.refreshAction==="clear");
        });
        if(!window.__sitePRefreshOutsideBound){
            window.__sitePRefreshOutsideBound=true;
            document.addEventListener("click",event=>{
                const activeMenu=document.getElementById("refreshMenu");
                const activeSettings=document.getElementById("refreshSettingsBtn");
                if(activeMenu&&!activeMenu.hidden&&!event.target.closest(".refresh-actions")){
                    activeMenu.hidden=true;
                    activeSettings?.setAttribute("aria-expanded","false");
                }
            });
        }
    }
}

/* =========================================================
   SHELL
   ========================================================= */

function renderShell(content){

    document
        .getElementById("view")
        .innerHTML = `

            ${renderHeader()}

            ${renderNavigation()}

            ${content}

        `;


    bindNavigation();
    bindCacheRefresh();

}


/* =========================================================
   HERO
   ========================================================= */

function hero(
    type,
    title,
    kicker,
    visual=""
){

    const s =
        state.site;


    return `

        <section
            class="
                hero
                hero-${type}
            ">


            <div class="hero-grid">
            </div>


            ${visual}


            <div class="hero-content">

                <button type="button"
                    class="back"
                    data-nav-action="sites">

                    → חזרה לבחירת אתרים

                </button>


                <div class="hero-kicker">

                    ${esc(kicker)}

                </div>


                <h2>

                    ${esc(title)}

                </h2>


                <div class="hero-meta">

                    ${
                        [
                            s.pikudName,
                            s.ugdaName,
                            s.areaName,
                            s.type,
                            s.character
                        ]
                        .filter(Boolean)
                        .map(
                            value => `

                                <span>
                                    ${esc(value)}
                                </span>

                            `
                        )
                        .join("")
                    }

                </div>

            </div>

        </section>

    `;

}


/* =========================================================
   HERO VISUALS
   ========================================================= */

function buildingHeroVisual(){

    return `

        <div class="hero-building-model">

            <div class="hero-floor f1"></div>
            <div class="hero-floor f2"></div>
            <div class="hero-floor f3"></div>

        </div>

    `;

}


function inventoryHeroVisual(){

    return `

        <div class="system-map">

            <div class="system-line l1"></div>
            <div class="system-line l2"></div>

            <div class="system-node electric">
                חשמל
            </div>

            <div class="system-node water">
                מים
            </div>

            <div class="system-node air">
                מיזוג
            </div>

            <div class="system-node garden">
                גינון
            </div>

        </div>

    `;

}


function illustratedHeroVisual(
    fileName,
    className
){

    return `

        <div class="hero-illustration ${esc(className)}" aria-hidden="true">

            <img src="${esc(fileName)}?v=hero-900-v1" alt="" decoding="async" loading="eager" fetchpriority="high">

        </div>

    `;

}


function roomsHeroVisual(){

    return illustratedHeroVisual(
        "rooms-hero.png",
        "hero-rooms-art"
    );

}


function inventoryEquipmentHeroVisual(){

    return illustratedHeroVisual(
        "inventory-hero.png",
        "hero-inventory-art"
    );

}


function issuesHeroVisual(){

    return illustratedHeroVisual(
        "issues-hero.png",
        "hero-issues-art"
    );

}


function treatmentsHeroVisual(){

    return illustratedHeroVisual(
        "treatments-hero.png",
        "hero-treatments-art"
    );

}


function reviewsHeroVisual(){

    return illustratedHeroVisual(
        "reviews-hero.png",
        "hero-reviews-art"
    );

}


function maintenanceHeroVisual(){

    return illustratedHeroVisual(
        "maintenance-hero.png",
        "hero-maintenance-art"
    );

}


function projectsHeroVisual(){

    return illustratedHeroVisual(
        "projects-hero.png",
        "hero-projects-art"
    );

}


function budgetExecutionHeroVisual(){

    return illustratedHeroVisual(
        "budget-hero.png",
        "hero-budget-art"
    );

}


function workOrdersHeroVisual(){

    return illustratedHeroVisual(
        "work-orders-hero.png",
        "hero-work-orders-art"
    );

}


function scheduleHeroVisual(){

    return illustratedHeroVisual(
        "schedule-hero.png",
        "hero-schedule-art"
    );

}


/* =========================================================
   DASHBOARD
   ========================================================= */


/* =========================================================
   SITE READINESS / COMPETENCY
   Same business logic as the previous competency flow:
   inventory pricing minus open issue cost, overall + category.
   ========================================================= */

const READINESS_BASE_CATEGORIES = [
    "תשתיות הכרחיות לחייל (תהל)",
    'טנ"א',
    "הנדסה",
    "תקשוב",
    "הגנת מחנה"
];

function canonicalReadinessCategory(value){
    const clean=String(value||"").trim().replace(/[״”]/g,'"').replace(/\s+/g," ");
    if(!clean)return "";
    if(clean.includes("תשתיות הכרחיות לחייל"))return READINESS_BASE_CATEGORIES[0];
    if(clean.includes("טנ")&&clean.includes("א"))return 'טנ"א';
    return clean;
}


function deepValueByKey(
    object,
    wantedKey
){

    if(
        object === null ||
        object === undefined
    ){
        return undefined;
    }


    if(
        typeof object !== "object"
    ){
        return undefined;
    }


    if(
        Object.prototype.hasOwnProperty.call(
            object,
            wantedKey
        )
    ){
        const direct =
            object[wantedKey];


        if(
            direct !== null &&
            direct !== undefined &&
            direct !== ""
        ){
            return direct;
        }
    }


    for(
        const value
        of Object.values(object)
    ){

        if(
            value &&
            typeof value === "object"
        ){

            const found =
                deepValueByKey(
                    value,
                    wantedKey
                );


            if(
                found !== undefined &&
                found !== null &&
                found !== ""
            ){
                return found;
            }

        }

    }


    return undefined;

}


function numberOrZero(
    value
){

    if(
        typeof value === "number" &&
        Number.isFinite(value)
    ){
        return value;
    }


    if(
        typeof value === "string"
    ){

        const cleaned =
            value
                .replace(/,/g,"")
                .replace(/[^\d.-]/g,"")
                .trim();


        const number =
            Number(cleaned);


        return Number.isFinite(number)
            ? number
            : 0;

    }


    return 0;

}


function clampPercent(
    value
){

    return Math.max(
        0,
        Math.min(
            100,
            Math.round(
                Number(value) || 0
            )
        )
    );

}


function isClosedIssue(
    issue
){

    const status =
        String(
            deepValueByKey(
                issue,
                "סטטוס"
            ) ??
            issue.status ??
            ""
        ).trim();


    return [
        "סגור",
        "סגורה",
        "נסגרה",
        "הושלם",
        "הושלמה",
        "בוצע",
        "טופל",
        "טופלה",
        "נדחה"
    ].includes(
        status
    );

}


function inventoryPrice(
    item
){

    return numberOrZero(
        deepValueByKey(
            item,
            "תמחור"
        ) ??
        item.totalCost ??
        item.pricing ??
        item.price ??
        item.cost ??
        (numberOrZero(item.unitCost)*Math.max(1,numberOrZero(item.quantity)))
    );

}


function linkedReadinessCategory(item,cache){
    const explicit=canonicalReadinessCategory(
        deepValueByKey(item,"קטגוריה ללא") ?? item.readinessCategory ?? item.category ?? ""
    );
    if(explicit)return explicit;
    const rooms=arr(cache?.rooms),buildings=arr(cache?.buildings);
    const roomId=String(item.roomId||"");
    const buildingId=String(item.buildingId||item.structureId||"");
    const room=roomId?rooms.find(row=>String(row.id||"")===roomId):null;
    const roomCategory=canonicalReadinessCategory(room?.category||room?.readinessCategory||"");
    if(roomCategory)return roomCategory;
    const building=buildingId
        ? buildings.find(row=>String(row.id||"")===buildingId)
        : buildings.find(row=>String(row.name||"").trim()&&String(row.name||"").trim()===String(item.buildingName||"").trim());
    return canonicalReadinessCategory(building?.category||building?.purposeCategory||"");
}

function inventoryReadinessCategory(item,cache){
    return linkedReadinessCategory(item,cache);

}


function issueCost(
    issue
){

    return numberOrZero(
        deepValueByKey(
            issue,
            "עלות כוללת"
        ) ??
        issue.totalCost ??
        issue.cost
    );

}


function issueReadinessCategory(issue,cache){
    return linkedReadinessCategory(issue,cache);

}


function calculateSiteReadiness(){

    const cache =
        getCache();


    if(!cache){
        return null;
    }


    const inventoryStatus =
        sourceStatus(
            "inventory"
        );


    const issuesStatus =
        sourceStatus(
            "issues"
        );


    if(
        inventoryStatus === "error" ||
        issuesStatus === "error"
    ){

        return {
            status:"error"
        };

    }


    if(
        inventoryStatus !== "loaded" ||
        issuesStatus !== "loaded"
    ){

        return {
            status:"loading"
        };

    }


    const inventory =
        arr(
            cache.inventory
        );


    const openIssues =
        arr(
            cache.issues
        ).filter(
            issue =>
                !isClosedIssue(
                    issue
                )
        );


    const inventoryCategories =
        inventory
            .map(
                item=>inventoryReadinessCategory(item,cache)
            )
            .filter(Boolean);


    const issueCategories =
        openIssues
            .map(
                issue=>issueReadinessCategory(issue,cache)
            )
            .filter(Boolean);


    const categories =
        unique([
            ...READINESS_BASE_CATEGORIES,
            ...inventoryCategories,
            ...issueCategories
        ]);


    const totalInventory =
        inventory.reduce(
            (sum,item) =>
                sum +
                inventoryPrice(item),
            0
        );


    const totalIssues =
        openIssues.reduce(
            (sum,issue) =>
                sum +
                issueCost(issue),
            0
        );


    /* A zero denominator is not evidence of 100% readiness. It normally means
       that pricing fields are absent, so expose the metric as unavailable. */
    const percent = totalInventory > 0
        ? clampPercent(((totalInventory-totalIssues)/totalInventory)*100)
        : null;


    const categoryData =
        categories.map(
            category => {

                const categoryInventoryItems =
                    inventory.filter(
                        item =>
                            inventoryReadinessCategory(
                                item,
                                cache
                            ) === category
                    );


                const categoryIssueItems =
                    openIssues.filter(
                        issue =>
                            issueReadinessCategory(
                                issue,
                                cache
                            ) === category
                    );


                const inventoryValue =
                    categoryInventoryItems.reduce(
                        (sum,item) =>
                            sum +
                            inventoryPrice(item),
                        0
                    );


                const issueValue =
                    categoryIssueItems.reduce(
                        (sum,issue) =>
                            sum +
                            issueCost(issue),
                        0
                    );


                const value = inventoryValue > 0
                    ? clampPercent(((inventoryValue-issueValue)/inventoryValue)*100)
                    : null;


                return {
                    name:category,
                    percent:value,
                    inventoryValue:inventoryValue,
                    issueValue:issueValue,
                    inventoryCount:
                        categoryInventoryItems.length,
                    issueCount:
                        categoryIssueItems.length
                };

            }
        );


    return {
        status:percent===null?"unavailable":"loaded",
        percent:percent,
        totalInventory:totalInventory,
        totalIssues:totalIssues,
        inventoryCount:inventory.length,
        issueCount:openIssues.length,
        categories:categoryData
    };

}


function formatMoneyCompact(
    value
){

    const number =
        Number(value) || 0;


    if(number >= 1000000){

        return "₪" +
            (
                number /
                1000000
            ).toFixed(
                number >= 10000000
                    ? 0
                    : 1
            ) +
            "M";

    }


    if(number >= 1000){

        return "₪" +
            (
                number /
                1000
            ).toFixed(
                number >= 100000
                    ? 0
                    : 1
            ) +
            "K";

    }


    return "₪" +
        Math.round(number)
            .toLocaleString("he-IL");

}


function readinessBuildingSvg(
    percent
){

    const p =
        clampPercent(
            percent
        );


    const y =
        184 -
        (
            p /
            100
        ) * 128;


    const h =
        184 -
        y;


    return `

        <svg
            class="readiness-building"
            viewBox="0 0 220 210"
            aria-label="כשירות ${p}%">


            <defs>

                <clipPath id="readinessBuildingClip">

                    <path
                        d="
                            M38 76
                            L108 40
                            L182 68
                            L182 166
                            L108 205
                            L38 184
                            Z
                        ">
                    </path>

                </clipPath>

            </defs>


            <g clip-path="url(#readinessBuildingClip)">

                <rect
                    class="building-fill"
                    x="24"
                    y="${y}"
                    width="175"
                    height="${h + 24}">
                </rect>

                <path
                    class="readiness-wave"
                    d="
                        M20 ${y + 4}
                        C55 ${y - 4},
                         78 ${y + 10},
                         110 ${y + 3}
                        S165 ${y - 3},
                         205 ${y + 4}
                    ">
                </path>

            </g>


            <path
                class="building-outline"
                d="
                    M38 76
                    L108 40
                    L182 68
                    L108 108
                    Z
                ">
            </path>


            <path
                class="building-outline"
                d="
                    M38 76
                    L38 184
                    L108 205
                    L108 108
                    Z
                ">
            </path>


            <path
                class="building-outline"
                d="
                    M108 108
                    L182 68
                    L182 166
                    L108 205
                    Z
                ">
            </path>


            <path
                class="building-gridline"
                d="
                    M38 112 L108 133 L182 94
                    M38 148 L108 169 L182 130
                    M72 87 L72 194
                    M145 88 L145 185
                ">
            </path>


            <path
                class="building-outline"
                d="
                    M61 127
                    L84 134
                    L84 160
                    L61 153
                    Z

                    M130 125
                    L158 110
                    L158 139
                    L130 154
                    Z
                ">
            </path>

        </svg>

    `;

}


function readinessMotif(
    category
){

    const name =
        normalize(
            category
        );


    if(
        name.includes("תהל") ||
        name.includes("תשתיות הכרחיות")
    ){

        return `
            <svg viewBox="0 0 120 90" aria-hidden="true">
                <path class="motif-line" d="M12 49h31v-18h35v18h30"/>
                <path class="motif-soft" d="M12 58h31v-18h35v18h30"/>
                <path class="motif-line" d="M32 49v22m56-22v22"/>
                <path class="motif-soft" d="M56 28c9 13 13 19 13 27a13 13 0 1 1-26 0c0-8 4-14 13-27Z"/>
            </svg>
        `;

    }


    if(
        name.includes("טנ") ||
        name.includes("אחזקה")
    ){

        return `
            <svg viewBox="0 0 120 90" aria-hidden="true">
                <circle class="motif-fill" cx="58" cy="47" r="22"/>
                <circle class="motif-line" cx="58" cy="47" r="8"/>
                <path class="motif-line" d="M58 16v10m0 42v10M27 47h10m42 0h10M36 25l7 7m30 30 7 7M80 25l-7 7M43 62l-7 7"/>
                <path class="motif-soft" d="M82 65 105 42m-7-8 8 8-8 8"/>
            </svg>
        `;

    }


    if(
        name.includes("הנדסה")
    ){

        return `
            <svg viewBox="0 0 120 90" aria-hidden="true">
                <path class="motif-fill" d="M18 70V38l42-21 42 21v32H18Z"/>
                <path class="motif-line" d="M18 38 60 17l42 21M34 48h17m18 0h17M34 59h17m18 0h17M53 70V58h14v12"/>
                <path class="motif-soft" d="M14 76h92"/>
            </svg>
        `;

    }


    if(
        name.includes("תקשוב") ||
        name.includes("תקשורת")
    ){

        return `
            <svg viewBox="0 0 120 90" aria-hidden="true">
                <circle class="motif-fill" cx="22" cy="46" r="8"/>
                <circle class="motif-fill" cx="60" cy="25" r="8"/>
                <circle class="motif-fill" cx="96" cy="48" r="8"/>
                <circle class="motif-fill" cx="58" cy="69" r="8"/>
                <path class="motif-line" d="M29 42 53 29m14 0 22 14M90 54 65 65M51 65 29 51"/>
                <path class="motif-soft" d="M38 46h42"/>
            </svg>
        `;

    }


    if(
        name.includes("הגנת מחנה") ||
        name.includes("הגנה")
    ){

        return `
            <svg viewBox="0 0 120 90" aria-hidden="true">
                <path class="motif-fill" d="M60 13 94 26v22c0 20-13 31-34 40-21-9-34-20-34-40V26Z"/>
                <path class="motif-line" d="M60 26v46M43 44h34"/>
                <path class="motif-soft" d="M15 74 29 56l14 18m34 0 14-18 14 18"/>
            </svg>
        `;

    }


    return `
        <svg viewBox="0 0 120 90" aria-hidden="true">
            <path class="motif-fill" d="M24 67V30h72v37H24Z"/>
            <path class="motif-line" d="M36 42h48M36 54h34"/>
            <path class="motif-soft" d="M19 73h82"/>
        </svg>
    `;

}


function readinessCategoryCard(
    category
){

    return `

        <article
            class="readiness-category"
            style="
                --readiness:
                ${clampPercent(category.percent)}%;
            ">


            <div class="readiness-category-head">

                <div class="readiness-category-name">
                    ${esc(category.name)}
                </div>

                <div class="readiness-category-value">
                    ${esc(category.percent)}
                    <small>%</small>
                </div>

            </div>


            <div class="readiness-motif">

                ${readinessMotif(
                    category.name
                )}

            </div>


            <div class="readiness-category-bar">

                <span></span>

            </div>


            <div class="readiness-category-meta">

                <div>
                    <span>שווי ציוד</span>
                    <strong>
                        ${esc(
                            formatMoneyCompact(
                                category.inventoryValue
                            )
                        )}
                    </strong>
                </div>

                <div>
                    <span>תקלות פתוחות</span>
                    <strong>
                        ${esc(
                            category.issueCount
                        )}
                    </strong>
                </div>

                <div>
                    <span>עלות השפעה</span>
                    <strong>
                        ${esc(
                            formatMoneyCompact(
                                category.issueValue
                            )
                        )}
                    </strong>
                </div>

            </div>

        </article>

    `;

}


function readinessLoadingHtml(){

    return `

        <div class="readiness-loading">

            <div>

                <div class="readiness-loading-scene">

                    <svg
                        viewBox="0 0 160 85"
                        aria-hidden="true">

                        <path
                            class="readiness-loading-line"
                            d="
                                M12 68
                                H45
                                V42
                                H75
                                V68
                                H108
                                V28
                                H143
                            ">
                        </path>

                        <path
                            class="readiness-loading-line"
                            d="
                                M45 42
                                60 31
                                75 42

                                M108 28
                                125 16
                                143 28
                            ">
                        </path>

                    </svg>

                </div>

                <div>
                    מחשב כשירות מתוך אינוונטר ותקלות פתוחות…
                </div>

            </div>

        </div>

    `;

}


function readinessPanel(){

    const readiness =
        calculateSiteReadiness();


    if(
        !readiness ||
        readiness.status === "loading"
    ){

        return `

            <section class="panel readiness-panel">

                <div class="panel-head">

                    <div>

                        <div class="panel-title">
                            כשירות האתר
                        </div>

                        <div class="panel-sub">
                            שווי אינוונטר מול השפעת תקלות פתוחות
                        </div>

                    </div>

                </div>

                ${readinessLoadingHtml()}

            </section>

        `;

    }


    if(
        readiness.status === "error"
    ){

        return `

            <section class="panel readiness-panel">

                <div class="panel-head">

                    <div>

                        <div class="panel-title">
                            כשירות האתר
                        </div>

                        <div class="panel-sub">
                            לא ניתן להשלים את החישוב כרגע
                        </div>

                    </div>

                </div>

                <div class="readiness-loading">
                    נדרש מידע תקין מאינוונטר ומתקלות.
                </div>

            </section>

        `;

    }

    if(readiness.status === "unavailable"){
        return `
            <section class="panel readiness-panel">
                <div class="panel-head"><div>
                    <div class="panel-title">כשירות האתר</div>
                    <div class="panel-sub">אין מספיק נתוני תמחור לחישוב מהימן</div>
                </div></div>
                <div class="readiness-loading">המדד יוצג לאחר שיתקבל שווי אינוונטר גדול מאפס.</div>
            </section>`;
    }


    return `

        <section class="panel readiness-panel">

            <div class="panel-head">

                <div>

                    <div class="panel-title">
                        כשירות האתר
                    </div>

                    <div class="panel-sub">
                        חישוב מקומי · ללא Highcharts · מתעדכן מנתוני האתר
                    </div>

                </div>

            </div>


            <div class="readiness-layout">


                <article class="readiness-main">

                    <div class="readiness-main-copy">

                        <div class="readiness-kicker">
                            כשירות משוקללת
                        </div>

                        <div class="readiness-number">
                            ${esc(readiness.percent)}
                            <small>%</small>
                        </div>

                        <div class="readiness-label">
                            כשירות אתר
                        </div>


                        <div class="readiness-meta">

                            <div class="readiness-meta-row">
                                <span>שווי אינוונטר</span>
                                <strong>
                                    ${esc(
                                        formatMoneyCompact(
                                            readiness.totalInventory
                                        )
                                    )}
                                </strong>
                            </div>

                            <div class="readiness-meta-row">
                                <span>עלות תקלות פתוחות</span>
                                <strong>
                                    ${esc(
                                        formatMoneyCompact(
                                            readiness.totalIssues
                                        )
                                    )}
                                </strong>
                            </div>

                            <div class="readiness-meta-row">
                                <span>תקלות פתוחות</span>
                                <strong>
                                    ${esc(
                                        readiness.issueCount
                                    )}
                                </strong>
                            </div>

                        </div>

                    </div>


                    <div>

                        ${readinessBuildingSvg(
                            readiness.percent
                        )}

                    </div>

                </article>


                <div class="readiness-categories">

                    ${
                        readiness.categories
                            .map(
                                readinessCategoryCard
                            )
                            .join("")
                    }

                </div>


            </div>

        </section>

    `;

}


function sourceStatus(
    source
){

    return (
        state.sourceStatus[source] ||
        "idle"
    );

}


function sourceValue(
    source
){

    const cache =
        getCache();


    if(
        sourceStatus(source) !==
        "loaded"
    ){

        return null;

    }


    if(source==="issues"){

        return arr(
            cache.issues
        ).filter(
            issue =>
                !isClosedIssue(
                    issue
                )
        ).length;

    }


    return arr(
        cache[source]
    ).length;

}


function sourceSvg(
    source
){

    if(source==="buildings"){

        return `
            <svg class="source-card-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                <path d="M12 53V24L32 13l20 11v29H12Z" stroke="currentColor" stroke-width="2"/>
                <path d="M20 30h8m8 0h8M20 38h8m8 0h8M27 53V44h10v9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
            </svg>
        `;

    }


    if(source==="inventory"){

        return `
            <svg class="source-card-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                <rect x="15" y="20" width="34" height="31" rx="2" stroke="currentColor" stroke-width="2"/>
                <path d="M23 20v-7h18v7M23 31h18M23 39h12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
            </svg>
        `;

    }


    if(source==="issues"){

        return `
            <svg class="source-card-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                <circle cx="32" cy="32" r="22" stroke="currentColor" stroke-width="2"/>
                <path d="M18 32h10l4-7 5 14 4-7h6" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
        `;

    }


    if(source==="treatments"){

        return `
            <svg class="source-card-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                <path d="M20 45 42 23M26 18l5 5m10 10 5 5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>
                <path d="M17 47a6 6 0 0 0 9 0" stroke="currentColor" stroke-width="2"/>
            </svg>
        `;

    }


    if(source==="reviews"){

        return `
            <svg class="source-card-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                <rect x="18" y="11" width="28" height="42" rx="2" stroke="currentColor" stroke-width="2"/>
                <path d="m25 35 5 5 11-14M25 21h14" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
        `;

    }


    return `
        <svg class="source-card-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">
            <circle cx="32" cy="32" r="22" stroke="currentColor" stroke-width="2"/>
        </svg>
    `;

}


function siteSourceCard(
    source,
    title,
    description
){

    const status =
        sourceStatus(
            source
        );


    const value =
        sourceValue(
            source
        );


    const statusText =
        status==="loaded"
            ? "הטעינה הושלמה"
            : status==="error"
                ? "שגיאה בטעינה"
                : "טוען נתונים…";


    const displayValue =
        value===null
            ? "טוען…"
            : value;


    return `

        <article
            class="
                site-source-card
                is-${status==="idle" ? "loading" : status}
            "
            data-source-card="${source}"
            data-go="${source}">


            <div class="source-card-top">

                <div>

                    <div class="source-card-title">
                        ${esc(title)}
                    </div>

                    <div class="source-card-description">
                        ${esc(description)}
                    </div>

                </div>


                ${sourceSvg(source)}

            </div>


            <div
                class="
                    source-card-value
                    ${value===null ? "loading-value" : ""}
                ">

                ${esc(displayValue)}

            </div>


            <div class="source-card-status">

                <span class="source-card-status-dot"></span>

                <span>
                    ${esc(statusText)}
                </span>

            </div>

        </article>

    `;

}


function renderSiteDashboard(){

    state.screen =
        "site";


    renderShell(`

        ${
            hero(
                "site",
                state.site.name,
                "תמונת מצב מחנה"
            )
        }


        ${readinessPanel()}


        <section class="panel">

            <div class="panel-head">

                <div>

                    <div class="panel-title">
                        סביבת המחנה
                    </div>

                    <div class="panel-sub">
                        כל שכבה נטענת בנפרד · ניתן להמשיך לעבוד בזמן הטעינה
                    </div>

                </div>

            </div>


            <div class="site-source-grid">

                ${siteSourceCard(
                    "buildings",
                    "מבנים",
                    "מבנה → קומה → חדר"
                )}

                ${siteSourceCard(
                    "inventory",
                    "אינוונטר",
                    "מערכות וציוד"
                )}

                ${siteSourceCard(
                    "issues",
                    "תקלות פתוחות",
                    "אירועים הדורשים טיפול"
                )}

                ${siteSourceCard(
                    "treatments",
                    "טיפולים",
                    "תחזוקה מתוכננת"
                )}

                ${siteSourceCard(
                    "reviews",
                    "ביקורות",
                    "ביקורות וממצאים"
                )}

            </div>

        </section>

    `);


    bindPortalClicks();

}


/* =========================================================
   KPI / PORTAL
   ========================================================= */

function kpi(
    label,
    value,
    note,
    screen
){

    return `

        <article
            class="kpi"
            data-go="${screen}">

            <div class="kpi-label">
                ${esc(label)}
            </div>

            <div class="kpi-value">
                ${esc(value)}
            </div>

            <div class="kpi-note">
                ${esc(note)}
            </div>

        </article>

    `;

}


function dashboardPortal(
    title,
    number,
    description,
    screen
){

    return `

        <article
            class="building-card"
            data-go="${screen}">

            <div class="building-model">

                <div class="building-layer one"></div>
                <div class="building-layer two"></div>
                <div class="building-layer three"></div>

            </div>

            <div class="card-title">
                ${esc(title)}
            </div>

            <div class="card-meta">

                <span>
                    ${esc(number)}
                </span>

                <span>
                    ${esc(description)}
                </span>

            </div>

        </article>

    `;

}


function bindPortalClicks(){

    document
        .querySelectorAll(
            "[data-go]"
        )
        .forEach(
            element => {

                element.onclick =
                    () => {

                        const screen =
                            element.dataset.go;


                        if(screen==="buildings")
                            renderBuildings();

                        if(screen==="inventory")
                            renderInventory();

                        if(screen==="issues")
                            renderIssues();

                        if(screen==="treatments")
                            renderTreatments();

                    };

            }
        );

}


/* =========================================================
   BUILDINGS
   ========================================================= */

function structureBuildingsReady(){
    const cache=getCache()||{};
    return Array.isArray(cache.buildings);
}
function saveStructureCache(){
    if(!state.site) return;
    const cache=getCache()||{};
    const sourceIsLoaded=source=>state.sourceStatus?.[source]==="loaded";
    const loadedRows=source=>
        sourceIsLoaded(source)&&Array.isArray(cache[source])
            ? cache[source]
            : null;
    const snapshot={
        version:"v3.inventoryEntityName",
        site:{id:state.site.id,name:state.site.name||""},
        savedAt:Date.now(),
        buildings:Array.isArray(cache.buildings)?cache.buildings:null,
        floors:loadedRows("floors"),
        rooms:loadedRows("rooms"),
        inventory:loadedRows("inventory"),
        data:{
            buildings:Array.isArray(cache.buildings)?cache.buildings:null,
            floors:loadedRows("floors"),
            rooms:loadedRows("rooms"),
            inventory:loadedRows("inventory")
        },
        complete:{
            buildings:Array.isArray(cache.buildings),
            floors:sourceIsLoaded("floors"),
            rooms:sourceIsLoaded("rooms"),
            inventory:sourceIsLoaded("inventory")
        },
        progress:{
            buildings:state.sourceProgress?.buildings||null,
            floors:state.sourceProgress?.floors||null,
            rooms:state.sourceProgress?.rooms||null,
            inventory:state.sourceProgress?.inventory||null
        }
    };
    try{
        sessionStorage.setItem("siteP.structureCache."+String(state.site.id),JSON.stringify(snapshot));
    }catch(error){
        console.warn("[SITEP] structure cache snapshot failed",error);
    }
}
function openStructure(buildingId=""){
    if(!state.site) return;

    /* Only buildings are required before entering Structure.
       Do not serialize floors/rooms/inventory before navigation. */
    if(!structureBuildingsReady()) return;

    /* Flush the browser-owned cache before leaving this document.  The
       structure screen can then reuse every row that already arrived. */
    persistSiteCacheNow();
    saveStructureCache();

    try{
        const backQs=new URLSearchParams(location.search);
        backQs.set("siteId",String(state.site.id||""));
        backQs.set("siteName",String(state.site.name||""));
        history.replaceState(null,"","index.html?"+backQs.toString());
    }catch(error){
        console.warn("[SITEP] return url sync failed",error);
    }

    const qs=new URLSearchParams({
        siteId:String(state.site.id||""),
        siteName:String(state.site.name||"")
    });
    if(buildingId) qs.set("buildingId",String(buildingId));

    qs.set("api", API_BASE);
    location.href="structure.html?"+qs.toString();
}

let structureWarmupDone=false;
function warmStructureView(){
    if(structureWarmupDone)return;
    structureWarmupDone=true;
    [
        ["prefetch","structure.html","document"],
        ["prefetch","structure.css","style"],
        ["prefetch","structure.js","script"],
        ["preload","building-hero.png?v=hero-900-v1","image"]
    ].forEach(([rel,href,as])=>{
        const link=document.createElement("link");
        link.rel=rel;
        link.href=href;
        link.as=as;
        document.head.appendChild(link);
    });
}
function renderBuildings(){
    openStructure();
}

function buildingCard(building){

    return `

        <article
            class="building-card"
            data-building-id="${esc(
                building.id
            )}">


            <div class="building-model">

                <div class="building-layer one"></div>
                <div class="building-layer two"></div>
                <div class="building-layer three"></div>

            </div>


            <div class="card-title">

                ${esc(
                    building.name ||
                    (
                        "מבנה "+
                        (
                            building.number ||
                            ""
                        )
                    )
                )}

            </div>


            <div class="card-meta">

                ${
                    building.number
                        ? `
                            <span>
                                מס׳ ${esc(
                                    building.number
                                )}
                            </span>
                        `
                        : ""
                }

                ${
                    building.floorsCount
                        ? `
                            <span>
                                ${esc(
                                    building.floorsCount
                                )}
                                קומות
                            </span>
                        `
                        : ""
                }

                ${
                    building.roomsCount
                        ? `
                            <span>
                                ${esc(
                                    building.roomsCount
                                )}
                                חדרים
                            </span>
                        `
                        : ""
                }

            </div>

        </article>

    `;

}


/* =========================================================
   BUILDING DETAIL
   ========================================================= */

function renderBuildingDetail(){

    const building =
        state.building;


    const cache =
        getCache();


    const floors =
        arr(cache.floors)
            .filter(
                floor =>
                    String(
                        floor.buildingId
                    ) ===
                    String(
                        building.id
                    )
            );


    const rooms =
        arr(cache.rooms)
            .filter(
                room =>
                    String(
                        room.buildingId
                    ) ===
                    String(
                        building.id
                    )
            );


    const inventory =
        arr(cache.inventory)
            .filter(
                item =>
                    String(
                        item.buildingId
                    ) ===
                    String(
                        building.id
                    )
            );


    renderShell(`

        ${
            hero(
                "buildings",
                building.name ||
                    "מבנה "+
                    (
                        building.number ||
                        ""
                    ),
                "פירוק המבנה",
                buildingHeroVisual()
            )
        }


        <section class="kpis">

            ${kpiStatic(
                "קומות",
                floors.length
            )}

            ${kpiStatic(
                "חדרים",
                rooms.length
            )}

            ${kpiStatic(
                "פריטי אינוונטר",
                inventory.length
            )}

            ${kpiStatic(
                "שטח",
                building.area || "—"
            )}

        </section>


        <section class="panel">

            <div class="panel-head">

                <div class="panel-title">
                    קומות המבנה
                </div>

                <button
                    class="clear"
                    data-screen="buildings">

                    חזרה למבנים

                </button>

            </div>


            <div class="building-grid">

                ${
                    floors.length
                        ? floors.map(
                            floor => `

                                <article
                                    class="building-card"
                                    data-floor-id="${esc(
                                        floor.id
                                    )}">

                                    <div class="building-model">

                                        <div class="building-layer one"></div>

                                    </div>

                                    <div class="card-title">

                                        קומה
                                        ${esc(
                                            floor.floorNumber ||
                                            floor.number ||
                                            ""
                                        )}

                                    </div>

                                    <div class="card-meta">

                                        <span>
                                            ${
                                                floor.roomsCount ||
                                                ""
                                            }
                                            חדרים
                                        </span>

                                    </div>

                                </article>

                            `
                        ).join("")
                        : empty(
                            "לא נמצאו קומות"
                        )
                }

            </div>

        </section>

    `);


    document
        .querySelectorAll(
            "[data-floor-id]"
        )
        .forEach(
            element => {

                element.onclick =
                    () => {

                        state.floor =
                            floors.find(
                                floor =>
                                    String(
                                        floor.id
                                    ) ===
                                    String(
                                        element.dataset.floorId
                                    )
                            );


                        renderFloorDetail();

                    };

            }
        );

}


/* =========================================================
   FLOOR / ROOMS
   ========================================================= */

function renderFloorDetail(){

    const cache =
        getCache();


    const rooms =
        arr(cache.rooms)
            .filter(
                room =>
                    String(
                        room.floorId
                    ) ===
                    String(
                        state.floor.id
                    )
            );


    renderShell(`

        ${
            hero(
                "buildings",
                "קומה "+
                    (
                        state.floor.floorNumber ||
                        state.floor.number ||
                        ""
                    ),
                state.building.name ||
                "מבנה",
                buildingHeroVisual()
            )
        }


        <section class="panel">

            <div class="panel-head">

                <div>

                    <div class="panel-title">
                        חדרי הקומה
                    </div>

                    <div class="panel-sub">
                        ${rooms.length}
                        חדרים
                    </div>

                </div>


                <button
                    class="clear"
                    data-legacy-building-back>

                    חזרה למבנה

                </button>

            </div>


            <div class="inventory-grid">

                ${
                    rooms.length
                        ? rooms.map(
                            room => `

                                <article
                                    class="inventory-card"
                                    data-room-id="${esc(
                                        room.id
                                    )}">

                                    <span class="inventory-subject">
                                        חדר
                                    </span>

                                    <div class="card-title">

                                        ${esc(
                                            room.name ||
                                            (
                                                "חדר "+
                                                (
                                                    room.number ||
                                                    ""
                                                )
                                            )
                                        )}

                                    </div>

                                    <div class="card-meta">

                                        ${
                                            room.category
                                                ? `
                                                    <span>
                                                        ${esc(
                                                            room.category
                                                        )}
                                                    </span>
                                                `
                                                : ""
                                        }

                                        ${
                                            room.subCategory
                                                ? `
                                                    <span>
                                                        ${esc(
                                                            room.subCategory
                                                        )}
                                                    </span>
                                                `
                                                : ""
                                        }

                                    </div>

                                </article>

                            `
                        ).join("")
                        : empty(
                            "לא נמצאו חדרים"
                        )
                }

            </div>

        </section>

    `);

    document.querySelector("[data-legacy-building-back]")?.addEventListener("click",renderBuildingDetail);


    document
        .querySelectorAll(
            "[data-room-id]"
        )
        .forEach(
            element => {

                element.onclick =
                    () => {

                        state.room =
                            rooms.find(
                                room =>
                                    String(
                                        room.id
                                    ) ===
                                    String(
                                        element.dataset.roomId
                                    )
                            );


                        renderRoomDetail();

                    };

            }
        );

}


/* =========================================================
   ROOM
   ========================================================= */

function renderRoomDetail(){

    const inventory =
        arr(
            getCache().inventory
        )
        .filter(
            item =>
                String(
                    item.roomId
                ) ===
                String(
                    state.room.id
                )
        );


    renderShell(`

        ${
            hero(
                "inventory",
                state.room.name ||
                    "חדר "+
                    (
                        state.room.number ||
                        ""
                    ),
                "אינוונטר בחדר",
                inventoryHeroVisual()
            )
        }


        ${inventoryGrid(
            inventory
        )}

    `);


    bindInventoryCards();

}


/* =========================================================
   INVENTORY
   ========================================================= */

function inventoryClass(item){

    const text =
        normalize(
            [
                inventorySubject(item),
                item.name
            ].join(" ")
        );


    if(
        text.includes("חשמל")
    )
        return "electric";


    if(
        text.includes("מים") ||
        text.includes("ביוב") ||
        text.includes("אינסטל")
    )
        return "water";


    if(
        text.includes("גינון")
    )
        return "garden";


    return "";

}


/* =========================================================
   ENTITY PAGES — SHARED VISUALS, FILTERS AND CHARTS
   ========================================================= */

const ENTITY_COLORS=["#20a8c9","#8dc63f","#7b52d3","#e91e63","#f0a33b","#2f9d82","#68798a","#d66d55"];

function inventorySubject(item){
    return String(item?.subjectName||item?.subject||"ללא נושא").trim()||"ללא נושא";
}

function inventoryManagement(item){
    return String(item?.management||item?.inventoryManagement||item?.managementMode||"").trim();
}

function isElectromechanicalSystem(item){
    const management=normalize(inventoryManagement(item));
    return /אלקטרו[\s־-]*מכ/.test(management)||/electro[\s-]*mechan/.test(management);
}

function linkedBuildingForSystem(item,buildings){
    const buildingId=String(item?.buildingId||item?.structureId||"").trim();
    const buildingNameKey=normalize(item?.buildingName||item?.buildingDescription||"");
    return arr(buildings).find(building=>buildingId&&String(building?.id||building?.buildingId||"")===buildingId) ||
        arr(buildings).find(building=>buildingNameKey&&normalize(buildingName(building))===buildingNameKey) || null;
}

function topicValue(record){
    return String(
        record?.subjectName || record?.subject || record?.issueType ||
        record?.type || record?.category ||
        record?.label || "כללי"
    ).trim() || "כללי";
}

function topicKind(value){
    const text=normalize(value);
    if(/חשמל|גנרטור|סולאר|pv/.test(text)) return "electric";
    if(/מים|ביוב|אינסטל|בריכ/.test(text)) return "water";
    if(/מיזוג|מזגן|אוורור/.test(text)) return "climate";
    if(/אש|כיבוי|גו[״\"]?כ/.test(text)) return "fire";
    if(/דלת|שער/.test(text)) return "door";
    if(/גינון|עץ|עצים/.test(text)) return "garden";
    if(/תקשורת|מחשב|רשת/.test(text)) return "network";
    if(/בינוי|שיפוץ|גג|מבנה/.test(text)) return "build";
    return "general";
}

function topicIconSvg(value){
    const icons={
        electric:`<path d="M13.5 2 5 13h6l-1 9 9-12h-6l.5-8Z"/>`,
        water:`<path d="M12 2S5.5 9.1 5.5 14.2a6.5 6.5 0 0 0 13 0C18.5 9.1 12 2 12 2Z"/><path d="M9 15.2c.4 1.4 1.4 2.2 3 2.5"/>`,
        climate:`<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M12 3l-2 2m2-2 2 2M12 21l-2-2m2 2 2-2"/>`,
        fire:`<path d="M13.2 2.5c.7 4.2-2.8 5-1.2 8.1 1.2-1.1 2.2-2.3 2.3-4 2.8 2.4 4.3 5 4.3 8A6.6 6.6 0 0 1 12 21a6.6 6.6 0 0 1-6.6-6.4c0-3.4 2-6.1 5.4-8.7-.3 2.5.7 3.8 2.4 4.7"/>`,
        door:`<path d="M6 21V4l11-2v19M6 21h13M14 12h.1"/>`,
        garden:`<path d="M12 21V9M12 14c-4.7 0-7.5-2.7-8-7 4.8-.2 7.5 2.4 8 7Zm0-3c.6-4.8 3.2-7.4 8-7-.2 4.7-3 7.1-8 7Z"/>`,
        network:`<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 21h8M12 16v5M7 9h.1m3 0h6"/>`,
        build:`<path d="m4 20 8-8m-5-7 3 3-2 2-3-3 2-2Zm8 8 4-4 4 4-4 4-4-4Z"/>`,
        general:`<path d="m12 2 8 4.5v11L12 22l-8-4.5v-11L12 2Z"/><path d="m4 6.5 8 4.5 8-4.5M12 11v11"/>`
    };
    return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${icons[topicKind(value)]}</svg>`;
}

function topicIcon(value,label=""){
    return `<span class="topic-icon topic-${topicKind(value)}" title="${esc(label||value||"כללי")}">${topicIconSvg(value)}</span>`;
}

const STATUS_TONE_COLORS=Object.freeze({
    success:"#299a76",danger:"#d94b58",warning:"#df951b",info:"#2c98bd",neutral:"#718896",
    draft:"#7b8791",approved:"#168f9a",progress:"#df951b",waiting:"#c48a19",
    deferred:"#7b52d3",paused:"#68798a",ontrack:"#2f9d82"
});

const PROJECT_STATUS_TONES=new Map([
    ["טרם החל","info"],["טרם הוחל","info"],["אושר","approved"],["נדחה","deferred"],
    ["בזמן","ontrack"],["הושלם","success"],["הסתיים","success"],
    ["מושהה","paused"],["באיחור","danger"]
]);

const PAKA_STATUS_TONES=new Map([
    ["טיוטה","draft"],["חדש","info"],["התקבל","approved"],["בעבודה","progress"],
    ["ממתין לבדיקות","waiting"],["בדיקות אושרו","approved"],["נסגר חשבון","success"],
    ["נדחה","deferred"],["סגור","success"],["ממתין לביקורת","waiting"],["באיחור","danger"]
]);

const PAKA_CLOSED_STATUSES=new Set(["סגור","נסגר חשבון","נדחה"]);
const PAKA_DONE_STATUSES=new Set(["סגור","נסגר חשבון"]);
const PROJECT_INACTIVE_STATUSES=new Set(["הושלם","הסתיים","סגור","סגורה","נדחה","מושהה","בוטל"]);

function scopedStatusTone(value,scope=""){
    const text=normalize(value);
    const scoped=scope==="project"?PROJECT_STATUS_TONES:scope==="paka"?PAKA_STATUS_TONES:null;
    if(scoped?.has(text))return scoped.get(text);
    if(/הושלם|הסתיים|בוצע|נסגר חשבון|סגור|תקין|אושר|פעיל|בתוקף/.test(text))return "success";
    if(/בוטל|פקע|חריגה|איחור|פתוח|תקלה|לא תקין/.test(text))return "danger";
    if(/נדחה/.test(text))return "deferred";
    if(/מושהה/.test(text))return "paused";
    if(/ממתין|בטיפול|בביצוע|בעבודה|בתהליך|חלקי/.test(text))return "warning";
    if(/חדש|נפתח|מתוכנן|טרם/.test(text))return "info";
    return "neutral";
}

function statusTone(value,scope=""){return scopedStatusTone(value,scope);}
function statusColor(value,scope=""){return STATUS_TONE_COLORS[statusTone(value,scope)]||STATUS_TONE_COLORS.neutral;}

function isPakaClosed(value){return PAKA_CLOSED_STATUSES.has(String(value||"").trim());}
function isPakaDone(value){return PAKA_DONE_STATUSES.has(String(value||"").trim());}
function isPakaActive(value){return !isPakaClosed(value);}
function isProjectInactive(value){
    return PROJECT_INACTIVE_STATUSES.has(String(value||"").trim());
}

function htmlCell(html){return {html:String(html||"")};}

function statusBadge(value,scope=""){
    const label=String(value||"לא הוגדר");
    return `<span class="status-badge status-${statusTone(label,scope)}"><i></i>${esc(label)}</span>`;
}

function displayDate(value){
    const timestamp=epochMs(value);
    return timestamp ? new Date(timestamp).toLocaleDateString("he-IL") : String(value||"");
}

function groupDistribution(items,labelFn,weightFn=()=>1){
    const groups=new Map();
    arr(items).forEach(item=>{
        const label=String(labelFn(item)||"לא הוגדר").trim()||"לא הוגדר";
        const weight=Number(weightFn(item));
        groups.set(label,(groups.get(label)||0)+(Number.isFinite(weight)&&weight>0?weight:0));
    });
    return [...groups.entries()].map(([label,value])=>({label,value})).filter(x=>x.value>0).sort((a,b)=>b.value-a.value);
}

function segmentedBarWidget(title,subtitle,data){
    const total=data.reduce((sum,item)=>sum+item.value,0);
    return `<article class="viz-card segmented-widget">
        <div class="viz-head"><div><strong>${esc(title)}</strong><span>${esc(subtitle||"")}</span></div><b>${esc(total.toLocaleString("he-IL"))}</b></div>
        <div class="segmented-bar" aria-label="${esc(title)}">${data.slice(0,8).map((item,index)=>`<span style="--segment:${ENTITY_COLORS[index%ENTITY_COLORS.length]};--segment-width:${total?item.value/total*100:0}%" title="${esc(item.label)}: ${esc(item.value)}"></span>`).join("")}</div>
        <div class="viz-legend">${data.slice(0,8).map((item,index)=>`<span><i style="background:${ENTITY_COLORS[index%ENTITY_COLORS.length]}"></i><b>${esc(item.label)}</b><em>${esc(item.value.toLocaleString("he-IL"))}</em></span>`).join("")||"<span>אין נתונים</span>"}</div>
    </article>`;
}

function pieWidget(title,subtitle,data,colorFor=null,maxItems=7){
    const shown=data.slice(0,maxItems);
    const total=shown.reduce((sum,item)=>sum+item.value,0);
    const colorAt=(item,index)=>typeof colorFor==="function"?colorFor(item,index):ENTITY_COLORS[index%ENTITY_COLORS.length];
    let cursor=0;
    const parts=shown.map((item,index)=>{
        const start=cursor;
        cursor+=total?item.value/total*100:0;
        return `${colorAt(item,index)} ${start}% ${cursor}%`;
    });
    return `<article class="viz-card pie-widget">
        <div class="viz-head"><div><strong>${esc(title)}</strong><span>${esc(subtitle||"")}</span></div></div>
        <div class="pie-layout"><div class="pie-chart" style="--pie:${parts.length?parts.join(","):"#e5edf1 0 100%"}"><span><b>${esc(total.toLocaleString("he-IL"))}</b><small>סה״כ</small></span></div>
        <div class="viz-legend">${shown.map((item,index)=>`<span><i style="background:${colorAt(item,index)}"></i><b>${esc(item.label)}</b><em>${esc(item.value.toLocaleString("he-IL"))}</em></span>`).join("")||"<span>אין נתונים</span>"}</div></div>
    </article>`;
}

function entityFilterBar(id,{search="חיפוש חופשי",selects=[]}={}){
    return `<section class="entity-filter-bar" id="${esc(id)}">
        <label class="entity-search"><span>חיפוש</span><input type="search" data-entity-search placeholder="${esc(search)}"></label>
        ${selects.map(select=>`<label><span>${esc(select.label)}</span><select data-filter-key="${esc(select.key)}"><option value="">הכול</option>${unique(select.values||[]).map(value=>`<option value="${esc(value)}">${esc(value)}</option>`).join("")}</select></label>`).join("")}
        <button type="button" class="filter-clear" data-filter-clear>ניקוי פילטרים</button>
        <div class="filter-result-count" data-filter-count></div>
    </section>`;
}

function filterAttrs(filters={},search=""){
    return `data-filter-item data-search="${esc(normalize(search))}" ${Object.entries(filters).map(([key,value])=>`data-filter-${key}="${esc(normalize(value))}"`).join(" ")}`;
}

function bindEntityFilters(id){
    const bar=document.getElementById(id);
    if(!bar)return;
    const scope=bar.closest(".entity-page")||document;
    const items=[...scope.querySelectorAll("[data-filter-item]")];
    const search=bar.querySelector("[data-entity-search]");
    const selects=[...bar.querySelectorAll("[data-filter-key]")];
    const count=bar.querySelector("[data-filter-count]");
    const apply=()=>{
        const q=normalize(search?.value);
        let visible=0;
        items.forEach(item=>{
            const searchMatch=!q||normalize(item.dataset.search).includes(q);
            const selectMatch=selects.every(select=>{
                const expected=normalize(select.value);
                return !expected||normalize(item.dataset["filter"+select.dataset.filterKey.charAt(0).toUpperCase()+select.dataset.filterKey.slice(1)])===expected;
            });
            item.hidden=!(searchMatch&&selectMatch);
            if(!item.hidden)visible++;
        });
        scope.querySelectorAll("[data-filter-group]").forEach(group=>{
            group.hidden=!group.querySelector("[data-filter-item]:not([hidden])");
        });
        if(count) count.textContent=`${visible} מתוך ${items.length}`;
    };
    search?.addEventListener("input",apply);
    selects.forEach(select=>select.addEventListener("change",apply));
    bar.querySelector("[data-filter-clear]")?.addEventListener("click",()=>{
        if(search)search.value="";
        selects.forEach(select=>select.value="");
        apply();
    });
    apply();
}

function roomBuilding(room,buildings){
    const roomBuildingId=String(room?.buildingId||"");
    const roomBuildingName=normalize(room?.buildingName);
    return buildings.find(building=>roomBuildingId&&String(building.id||building.buildingId||"")===roomBuildingId) ||
        buildings.find(building=>roomBuildingName&&normalize(building.name||building.buildingName)===roomBuildingName) || null;
}

function roomBuildingPurpose(room,buildings){
    const building=roomBuilding(room,buildings);
    return building?.purpose||building?.category||building?.buildingType||"ללא ייעוד";
}

function roomTree(rooms,buildings){
    const byBuilding=new Map();
    rooms.forEach(room=>{
        const buildingName=room.buildingName||"ללא מבנה";
        const key=String(room.buildingId||buildingName);
        if(!byBuilding.has(key))byBuilding.set(key,{name:buildingName,purpose:roomBuildingPurpose(room,buildings),rooms:[]});
        byBuilding.get(key).rooms.push(room);
    });
    return `<div class="room-tree">${[...byBuilding.values()].map(building=>{
        const byFloor=new Map();
        building.rooms.forEach(room=>{
            const floor=room.floorName||"ללא קומה";
            if(!byFloor.has(floor))byFloor.set(floor,[]);
            byFloor.get(floor).push(room);
        });
        return `<details open class="room-tree-building" data-filter-group>
            <summary><span class="room-tree-icon">▥</span><strong>${esc(building.name)}</strong><small>${esc(building.purpose)} · ${building.rooms.length} חדרים</small></summary>
            <div class="room-tree-floors">${[...byFloor.entries()].map(([floor,floorRooms])=>`<details open class="room-tree-floor" data-filter-group>
                <summary><span>קומה</span><strong>${esc(floor)}</strong><small>${floorRooms.length} חדרים</small></summary>
                <div class="entity-card-grid">${floorRooms.map(room=>`<article class="entity-card room-entity-card" data-room-id="${esc(room.id)}" ${filterAttrs({building:room.buildingName,floor:room.floorName,category:room.category,purpose:building.purpose},[room.name,room.number,room.buildingName,room.floorName,room.category,room.subCategory,building.purpose].join(" "))}>
                    ${topicIcon(room.category||building.purpose||"מבנה",room.category)}
                    <div class="entity-card-copy"><span class="entity-card-kicker">${esc(building.purpose)} · ${esc(room.floorName||"ללא קומה")}</span><strong>${esc(room.name||`חדר ${room.number||""}`)}</strong><small>${esc([room.category,room.subCategory].filter(Boolean).join(" · ")||"ללא סיווג")}</small></div>
                    <span class="entity-card-arrow">←</span>
                </article>`).join("")}</div>
            </details>`).join("")}</div>
        </details>`;
    }).join("")}</div>`;
}

function renderRooms(){
    state.screen="rooms";
    const rooms=arr(getCache().rooms);
    const buildings=arr(getCache().buildings);
    const byPurpose=groupDistribution(rooms,room=>roomBuildingPurpose(room,buildings));
    renderShell(`<div class="entity-page rooms-page">
        ${hero("buildings","חדרים",state.site.name,roomsHeroVisual())}
        <section class="entity-dashboard room-purpose-dashboard">
            ${segmentedBarWidget("חדרים לפי ייעוד מבנה","מספר החדרים בכל ייעוד ברחבי המחנה",byPurpose)}
        </section>
        ${entityFilterBar("roomsFilters",{
            search:"שם או מספר חדר",
            selects:[
                {key:"purpose",label:"ייעוד מבנה",values:rooms.map(room=>roomBuildingPurpose(room,buildings))},
                {key:"building",label:"מבנה",values:rooms.map(x=>x.buildingName)},
                {key:"floor",label:"קומה",values:rooms.map(x=>x.floorName)},
                {key:"category",label:"קטגוריה",values:rooms.map(x=>x.category)}
            ]
        })}
        <section class="panel">
            <div class="panel-head"><div><div class="panel-title">חדרי המחנה</div><div class="panel-sub">${rooms.length} חדרים · לחץ לפתיחת האינוונטר בחדר</div></div></div>
            ${rooms.length?roomTree(rooms,buildings):empty("לא נמצאו חדרים")}
        </section>
    </div>`);
    document.querySelectorAll("[data-room-id]").forEach(element=>{
        element.onclick=()=>{
            state.room=rooms.find(room=>String(room.id)===String(element.dataset.roomId));
            if(state.room)renderRoomDetail();
        };
    });
    bindEntityFilters("roomsFilters");
}


function renderInventory(){
    state.screen="inventory";
    const inventory=arr(getCache().inventory);
    const bySubject=groupDistribution(inventory,inventorySubject,item=>Number(item.quantity)||1);
    const byType=groupDistribution(inventory,item=>item.inventoryType||"ללא סוג",item=>Number(item.quantity)||1);
    const byBuilding=groupDistribution(inventory,item=>item.buildingName||"ללא מבנה",item=>Number(item.quantity)||1);
    renderShell(`<div class="entity-page inventory-page">
        ${hero("inventory","אינוונטר ומערכות",state.site.name,inventoryEquipmentHeroVisual())}
        <section class="entity-dashboard inventory-dashboard">
            ${segmentedBarWidget("כמות לפי נושא","חלוקת כלל היחידות באינוונטר",bySubject)}
            ${segmentedBarWidget("כמות לפי סוג אינוונטר","חלוקה לפי סוג הפריט",byType)}
            ${pieWidget("כמות לפי מבנה","המבנים בעלי הכמות הגבוהה ביותר",byBuilding)}
        </section>
        ${entityFilterBar("inventoryFilters",{
            search:"ציוד, יצרן או מיקום",
            selects:[
                {key:"subject",label:"נושא",values:inventory.map(inventorySubject)},
                {key:"type",label:"סוג אינוונטר",values:inventory.map(x=>x.inventoryType)},
                {key:"building",label:"מבנה",values:inventory.map(x=>x.buildingName)},
                {key:"status",label:"מצב / כשירות",values:inventory.map(x=>x.readiness||x.status||x.condition)}
            ]
        })}
        ${inventoryGroupedGrid(inventory)}
    </div>`);
    bindInventoryCards();
    bindEntityFilters("inventoryFilters");
}

function inventoryGroupedGrid(inventory){
    const byType=new Map();
    inventory.forEach(item=>{
        const type=item.inventoryType||"ללא סוג";
        const subject=inventorySubject(item)||"ללא נושא";
        if(!byType.has(type))byType.set(type,new Map());
        const subjects=byType.get(type);
        if(!subjects.has(subject))subjects.set(subject,[]);
        subjects.get(subject).push(item);
    });
    return `<section class="panel inventory-group-panel">
        <div class="panel-head"><div><div class="panel-title">ציוד ומערכות לפי סוג ונושא</div><div class="panel-sub">${inventory.length} פריטים · לחץ לפרטים</div></div></div>
        <div class="inventory-groups">${inventory.length?[...byType.entries()].map(([type,subjects])=>`<details open class="inventory-type-group" data-filter-group>
            <summary><strong>${esc(type)}</strong><small>${[...subjects.values()].reduce((sum,items)=>sum+items.length,0)} פריטים</small></summary>
            <div class="inventory-subject-groups">${[...subjects.entries()].map(([subject,items])=>`<section class="inventory-subject-group" data-filter-group>
                <div class="inventory-subject-heading">${topicIcon(subject,subject)}<strong>${esc(subject)}</strong><small>${items.length}</small></div>
                <div class="inventory-grid rich-inventory-grid">${items.map(item=>inventoryCardMarkup(item,true)).join("")}</div>
            </section>`).join("")}</div>
        </details>`).join(""):empty("לא נמצאו פריטי אינוונטר")}</div>
    </section>`;
}

function inventoryCardMarkup(item,withFilters=false){
    const subject=inventorySubject(item);
    const status=item.readiness||item.status||item.condition||item.inspectionStatus||"לא הוגדר";
    const next=item.nextReviewDate||item.nextReview||"";
    const attrs=withFilters?filterAttrs({subject,type:item.inventoryType,building:item.buildingName,status},[item.name,item.inventoryName,item.inventoryType,item.manufacturer,item.location,item.buildingName,item.roomName,subject,status].join(" ")):"";
    return `<article class="inventory-card rich-entity-card ${inventoryClass(item)}" data-inventory-id="${esc(item.id)}" ${attrs}>
        <div class="entity-card-motif">${topicIconSvg(subject)}</div>
        <div class="inventory-card-top">${topicIcon(subject,subject)}<span class="inventory-subject">${esc(subject)}</span>${statusBadge(status)}</div>
        <div class="card-title">${esc(item.name||item.inventoryName||"פריט אינוונטר")}</div>
        <div class="card-meta card-meta-grid">
            ${item.inventoryType?`<span><b>סוג אינוונטר</b>${esc(item.inventoryType)}</span>`:""}
            ${item.buildingName?`<span><b>מבנה</b>${esc(item.buildingName)}</span>`:""}
            ${item.roomName?`<span><b>חדר</b>${esc(item.roomName)}</span>`:""}
            ${item.manufacturer?`<span><b>יצרן</b>${esc(item.manufacturer)}</span>`:""}
            <span><b>כמות</b>${esc(item.quantity||1)}</span>
            ${item.totalCost?`<span><b>שווי</b>${esc(moneyShort(item.totalCost))}</span>`:""}
            ${next?`<span class="next-review"><b>ביקורת הבאה</b>${esc(displayDate(next))}</span>`:`<span class="next-review is-missing"><b>ביקורת הבאה</b>לא נקבעה</span>`}
        </div>
    </article>`;
}


function inventoryGrid(inventory,withFilters=false){
    return `<section class="panel">
        <div class="panel-head"><div><div class="panel-title">ציוד ומערכות</div><div class="panel-sub">${inventory.length} פריטים · לחץ לפרטים</div></div></div>
        <div class="inventory-grid rich-inventory-grid">
            ${inventory.length?inventory.map(item=>{
                const subject=inventorySubject(item);
                const status=item.readiness||item.status||item.condition||item.inspectionStatus||"לא הוגדר";
                const next=item.nextReviewDate||item.nextReview||"";
                const attrs=withFilters?filterAttrs({subject,building:item.buildingName,status},[item.name,item.inventoryName,item.manufacturer,item.location,item.buildingName,item.roomName,subject,status].join(" ")):"";
                return `<article class="inventory-card rich-entity-card ${inventoryClass(item)}" data-inventory-id="${esc(item.id)}" ${attrs}>
                    <div class="entity-card-motif">${topicIconSvg(subject)}</div>
                    <div class="inventory-card-top">${topicIcon(subject,subject)}<span class="inventory-subject">${esc(subject)}</span>${statusBadge(status)}</div>
                    <div class="card-title">${esc(item.name||item.inventoryName||"פריט אינוונטר")}</div>
                    <div class="card-meta card-meta-grid">
                        ${item.inventoryType?`<span><b>סוג אינוונטר</b>${esc(item.inventoryType)}</span>`:""}
                        ${item.buildingName?`<span><b>מבנה</b>${esc(item.buildingName)}</span>`:""}
                        ${item.roomName?`<span><b>חדר</b>${esc(item.roomName)}</span>`:""}
                        ${item.manufacturer?`<span><b>יצרן</b>${esc(item.manufacturer)}</span>`:""}
                        <span><b>כמות</b>${esc(item.quantity||1)}</span>
                        ${item.totalCost?`<span><b>שווי</b>${esc(moneyShort(item.totalCost))}</span>`:""}
                        ${next?`<span class="next-review"><b>ביקורת הבאה</b>${esc(displayDate(next))}</span>`:`<span class="next-review is-missing"><b>ביקורת הבאה</b>לא נקבעה</span>`}
                    </div>
                </article>`;
            }).join(""):empty("לא נמצאו פריטי אינוונטר")}
        </div>
    </section>`;
}


function bindInventoryCards(){

    const inventory =
        arr(
            getCache().inventory
        );


    document
        .querySelectorAll(
            "[data-inventory-id]"
        )
        .forEach(
            element => {

                element.onclick =
                    () => {

                        const item =
                            inventory.find(
                                inventoryItem =>
                                    String(
                                        inventoryItem.id
                                    ) ===
                                    String(
                                        element.dataset
                                            .inventoryId
                                    )
                            );


                        openInventoryDrawer(
                            item
                        );

                    };

            }
        );

}


/* =========================================================
   INVENTORY DETAIL
   ========================================================= */

function openInventoryDrawer(item){

    if(!item)
        return;


    state.inventoryItem =
        item;


    const wrapper =
        document.createElement(
            "div"
        );


    wrapper.className =
        "drawer-backdrop";


    wrapper.innerHTML = `

        <aside class="drawer entity-drawer">

            <div class="drawer-motif">${topicIconSvg(inventorySubject(item))}</div>

            <button
                class="drawer-close">

                סגירה ×

            </button>


            <div class="drawer-heading">${topicIcon(inventorySubject(item),inventorySubject(item))}<div><h2 class="drawer-title">${esc(item.name||item.inventoryName||"פריט אינוונטר")}</h2><div class="drawer-sub">נושא: ${esc(inventorySubject(item))}</div></div></div>


            <div class="detail-grid">
                ${detail("סוג אינוונטר",item.inventoryType||item.type)}
                ${detail("כשירות",item.readiness||item.status||item.condition)}
                ${detail("קטגוריית כשירות",item.readinessCategory)}
                ${detail("תת קטגוריה",item.readinessSubCategory)}
                ${detail("סטטוס ביקורת",item.inspectionStatus)}
                ${detail("ביקורת אחרונה",displayDate(item.lastReviewDate||item.lastReview))}
                ${detail("ביקורת הבאה",displayDate(item.nextReviewDate||item.nextReview))}
                ${detail("יצרן",item.manufacturer)}
                ${detail("כמות",item.quantity)}
                ${detail("מיקום",item.location)}
                ${detail("שנת התקנה",item.installationYear)}
                ${detail("מספר יצרן",item.manufacturerSerial)}
                ${detail("מספר צ׳",item.militaryNumber)}
                ${detail("עלות יחידה",item.unitCost?moneyShort(item.unitCost):"")}
                ${detail("שווי כולל",item.totalCost?moneyShort(item.totalCost):"")}
                ${detail("עלות אחזקה שנתית",item.annualMaintenanceCost?moneyShort(item.annualMaintenanceCost):"")}
                ${detail("מבנה",item.buildingName)}
                ${detail("קומה",item.floorName)}
                ${detail("חדר",item.roomName)}
                ${detail("תיאור",item.description||item.systemDescription||item.buildingDescription)}
            </div>

        </aside>

    `;


    document.body.appendChild(
        wrapper
    );


    wrapper
        .querySelector(
            ".drawer-close"
        )
        .onclick =
            () =>
                wrapper.remove();


    wrapper.onclick =
        event => {

            if(
                event.target ===
                wrapper
            ){

                wrapper.remove();

            }

        };

}


/* =========================================================
   ISSUES
   ========================================================= */

function renderIssues(){
    state.screen="issues";
    const issues=arr(getCache().issues);
    const openIssues=issues.filter(issue=>!isClosedIssue(issue));
    const now=Date.now();
    const overdueIssues=openIssues.filter(issue=>{
        const due=itemDate(issue,["targetTs","targetDate","dueTs","dueDate","slaTs","slaDate"]);
        return due!==null&&due<now;
    }).length;
    const issueSubjects=new Set(issues.map(topicValue).filter(Boolean)).size;
    const openBySubject=groupDistribution(openIssues,topicValue);
    renderShell(`<div class="entity-page issues-page">
        ${hero("issues","תקלות",state.site.name,issuesHeroVisual())}
        <section class="entity-dashboard issue-dashboard">
            <div class="kpis compact-kpis">
                ${kpiStatic("תקלות פתוחות",openIssues.length)}
                ${kpiStatic("תקלות סגורות",issues.length-openIssues.length)}
                ${kpiStatic("עברו מועד יעד",overdueIssues)}
                ${kpiStatic("נושאים",issueSubjects)}
            </div>
            ${pieWidget("תקלות פתוחות לפי נושא","חלוקת מוקדי הטיפול הפעילים",openBySubject)}
        </section>
        ${entityFilterBar("issueFilters",{
            search:"תיאור, מספר פנייה או ציוד",
            selects:[
                {key:"subject",label:"נושא",values:issues.map(topicValue)},
                {key:"building",label:"מבנה",values:issues.map(x=>x.buildingName)},
                {key:"status",label:"סטטוס",values:issues.map(x=>x.status)},
                {key:"priority",label:"דחיפות",values:issues.map(x=>x.priority)}
            ]
        })}
        <section class="panel">
            <div class="panel-head"><div><div class="panel-title">תקלות המחנה</div><div class="panel-sub">${issues.length} רשומות · לחץ לפרטים</div></div></div>
            ${recordsTable(["נושא","תיאור","מיקום","דחיפות","סוג","סטטוס","נפתחה","עלות"],issues.map(issue=>{
                const subject=topicValue(issue);
                const status=issue.status||"לא הוגדר";
                return {id:issue.id,search:[subject,issue.description,issue.requestNumber,issue.equipmentNumber,issue.buildingName,issue.roomName,status].join(" "),filter:{subject,building:issue.buildingName,status,priority:issue.priority},values:[
                    htmlCell(`<span class="table-topic">${topicIcon(subject,subject)}<b>${esc(subject)}</b></span>`),
                    issue.description||issue.issueType||"—",
                    [issue.buildingName,issue.floorName,issue.roomName].filter(Boolean).join(" · ")||"—",
                    issue.priority||issue.outageLevel||"—",
                    issue.issueKind||issue.classification||"—",
                    htmlCell(statusBadge(status)),
                    displayDate(issue.createdDate||issue.createdAt||issue.openDate),
                    issue.totalCost?moneyShort(issue.totalCost):"—"
                ]};
            }),"issue")}
        </section>
    </div>`);
    bindRecordRows(issues,"issue");
    bindEntityFilters("issueFilters");
}


/* =========================================================
   TREATMENTS
   ========================================================= */

function renderTreatments(){

    state.screen =
        "treatments";


    const items =
        arr(
            getCache().treatments
        );

    const treatmentNow=Date.now();
    const treatmentYearStart=new Date(new Date().getFullYear(),0,1).getTime();
    const treatmentNextYear=new Date(new Date().getFullYear()+1,0,1).getTime();
    const completedStatuses=new Set(["בוצע","הושלם","הושלמה","סגור","סגורה"]);
    const completedThisYear=items.filter(item=>{
        const completed=itemDate(item,["actualEndTs","actualEndDate"]);
        return completed!==null&&completed>=treatmentYearStart&&completed<treatmentNextYear;
    }).length;
    const overdueTreatments=items.filter(item=>{
        const target=itemDate(item,["targetTs","targetDate","estimatedEndTs","estimatedEndDate"]);
        return target!==null&&target<treatmentNow&&!completedStatuses.has(String(item.status||"").trim());
    }).length;
    const upcomingTreatments=items.filter(item=>{
        const target=itemDate(item,["targetTs","targetDate","estimatedEndTs","estimatedEndDate"]);
        return target!==null&&target>=treatmentNow&&target<=treatmentNow+14*86400000;
    }).length;


    renderShell(`

        ${
            hero(
                "treatments",
                "טיפולים",
                state.site.name,
                treatmentsHeroVisual()
            )
        }

        <section class="kpis">
            ${kpiStatic("כל הטיפולים",items.length)}
            ${kpiStatic("בוצעו השנה",completedThisYear)}
            ${kpiStatic("באיחור",overdueTreatments)}
            ${kpiStatic("ב־14 הימים הקרובים",upcomingTreatments)}
        </section>


        <section class="panel">

            <div class="panel-head">

                <div>

                    <div class="panel-title">
                        תכנית הטיפולים
                    </div>

                    <div class="panel-sub">

                        ${items.length}
                        טיפולים · לחץ לפרטים

                    </div>

                </div>

            </div>


            ${recordsTable(
                [
                    "טיפול",
                    "נושא",
                    "אינוונטר",
                    "יעד",
                    "סטטוס"
                ],

                items.map(
                    item => ({

                        id:item.id,

                        values:[
                            item.treatmentName ||
                            item.planName ||
                            "",

                            item.subjectName ||
                            "",

                            item.inventoryName ||
                            "",

                            item.targetDate ||
                            "",

                            item.status ||
                            ""
                        ],

                        raw:item
                    })
                ),

                "treatment"
            )}

        </section>

    `);


    bindRecordRows(
        items,
        "treatment"
    );

}


/* =========================================================
   REVIEWS
   ========================================================= */

function renderReviews(){
    state.screen="reviews";
    const items=arr(getCache().reviews);
    const inventory=arr(getCache().inventory);
    const reviewYearStart=new Date(new Date().getFullYear(),0,1).getTime();
    const reviewNextYear=new Date(new Date().getFullYear()+1,0,1).getTime();
    const reviewsThisYear=items.filter(item=>{
        const date=itemDate(item,["dateTs","date","actualDateTs","actualDate"]);
        return date!==null&&date>=reviewYearStart&&date<reviewNextYear;
    }).length;
    const findingCount=items.reduce((sum,item)=>sum+numberOrZero(item.findingsCount??item.findings),0);
    const reviewObjects=new Set(items.map(item=>item.inventoryName||item.floorName||item.buildingName||"").filter(Boolean)).size;


    const byBuilding=groupDistribution(items,item=>item.buildingName||"ללא מבנה");
    const byType=groupDistribution(items,item=>item.type||item.subType||"לא הוגדר");
    const nextFor=item=>{
        const linked=inventory.find(inv=>String(inv.id||inv.inventoryId)===String(item.inventoryId||""));
        return item.nextReviewDate||item.nextReview||linked?.nextReviewDate||linked?.nextReview||"";
    };
    renderShell(`<div class="entity-page reviews-page">
        ${hero("reviews","ביקורות",state.site.name,reviewsHeroVisual())}
        <section class="kpis compact-kpis">
            ${kpiStatic("כל הביקורות",items.length)}${kpiStatic("ביקורות השנה",reviewsThisYear)}${kpiStatic("ממצאים",findingCount)}${kpiStatic("אובייקטים שנבדקו",reviewObjects)}
        </section>
        <section class="entity-dashboard two-columns">
            ${pieWidget("ביקורות לפי מבנה","היקף הביקורות בכל מבנה",byBuilding)}
            ${segmentedBarWidget("סוגי ביקורות","חלוקה לפי סוג ותת־סוג",byType)}
        </section>
        ${entityFilterBar("reviewFilters",{
            search:"אובייקט, מדווח או ממצא",
            selects:[
                {key:"building",label:"מבנה",values:items.map(x=>x.buildingName)},
                {key:"type",label:"סוג ביקורת",values:items.map(x=>x.type||x.subType)},
                {key:"status",label:"סטטוס",values:items.map(x=>x.status)}
            ]
        })}
        <section class="panel">
            <div class="panel-head"><div><div class="panel-title">ביקורות וממצאים</div><div class="panel-sub">${items.length} ביקורות · סטטוס ותאריכים</div></div></div>
            ${recordsTable(["סוג","אובייקט","מבנה","תאריך ביקורת","ביקורת הבאה","ממצאים","סטטוס"],items.map(item=>{
                const type=item.type||item.subType||"ביקורת";
                const status=item.status||"לא הוגדר";
                return {id:item.id,search:[type,item.inventoryName,item.buildingName,item.floorName,item.appReporterName,item.systemReporterName,status].join(" "),filter:{building:item.buildingName,type,status},values:[
                    htmlCell(`<span class="table-topic">${topicIcon(type,type)}<b>${esc(type)}</b></span>`),
                    item.inventoryName||item.floorName||item.buildingName||"—",
                    item.buildingName||"—",
                    displayDate(item.date),
                    displayDate(nextFor(item))||"לא נקבעה",
                    item.findingsCount||0,
                    htmlCell(statusBadge(status))
                ]};
            }),"review")}
        </section>
    </div>`);
    bindRecordRows(items,"review");
    bindEntityFilters("reviewFilters");
}


/* =========================================================
   MAINTENANCE / CONTRACT MOTIFS
   ========================================================= */

function maintenanceGroup(contract){
    const value=normalize([contract?.serviceType,contract?.contractorName,contract?.sourceName,contract?.label].filter(Boolean).join(" "));
    if(value.includes("קמפוס"))return "קמפוס";
    if(value.includes("רגינט")||value.includes("רג'ינט")||value.includes("רג׳ינט"))return "רגינטי";
    if(value.includes("קבלנ")||value.includes("קבלן"))return "קבלני";
    return "אחר";
}

function maintenanceCard(contract){
    return `<article class="maintenance-card ${serviceClass(contract.label)}" data-record-type="maintenance" data-record-id="${esc(contract.key)}" ${filterAttrs({response:contract.serviceType,status:contract.status},[contract.label,contract.serviceType,contract.contractorName,contract.sourceName,...contract.linkedPaka.map(x=>x.pakaNumber||x.subjectName)].join(" "))}>
        <div class="maintenance-icon">${topicIcon(contract.label,contract.label)}</div>
        <div class="maintenance-copy"><span>${esc(contract.label)}</span><strong>${esc(contract.serviceType||"לא הוגדר מענה")}</strong><small>${esc(contract.contractorName||contract.sourceName||"אין מקור מקושר")}</small></div>
        <div class="maintenance-facts">
            ${contract.expiryTs?`<span><b>תוקף</b>${esc(displayDate(contract.expiryTs))}</span>`:""}
            ${contract.sourceType==="contract"&&contract.linkedBudget.length?`<span><b>יתרה</b>${esc(moneyShort(contract.remaining))}</span>`:""}
            ${contract.direct?.utilization!==null&&contract.direct?.utilization!==undefined?`<span><b>ניצול</b>${esc(contract.direct.utilization)}%</span>`:""}
            ${contract.linkedPaka.length?`<span><b>פק״עות</b>${contract.linkedPaka.length}</span>`:""}
        </div>
        ${statusBadge(contract.status)}
    </article>`;
}

function renderMaintenance(){
    state.screen="maintenance";
    const cache=getCache();
    const details=arr(cache.budgetDetails);
    const withdrawals=arr(cache.withdrawals);
    const paka=arr(cache.paka);
    const liveContracts=arr(cache.contracts);
    const sameContract=(contract,row)=>{
        const sourceId=String(contract.sourceId||"");
        const sourceName=normalize(contract.sourceName);
        return (sourceId&&[row.contractId,row.workFileId,row.budgetDetailId].some(value=>String(value||"")===sourceId)) ||
            (sourceName&&[row.contractName,row.contractTitle,row.workFileName,row.orderNumber].some(value=>normalize(value)===sourceName));
    };
    const contracts=arr(state.site.contracts).map(contract=>{
        const direct=liveContracts.find(row=>String(row.id)===String(contract.sourceId||"")) || liveContracts.find(row=>normalize(row.subjectName)===normalize(contract.label));
        const linkedBudget=details.filter(row=>sameContract(contract,row));
        const linkedWithdrawals=withdrawals.filter(row=>sameContract(contract,row));
        const linkedPaka=paka.filter(row=>sameContract(contract,row));
        const expiryCandidates=linkedBudget.map(row=>itemDate(row,["contractEndTs","contractEndDate"])).filter(Boolean);
        const expiryTs=itemDate(direct,["endTs","endDate"])||(expiryCandidates.length?Math.max(...expiryCandidates):null);
        const calculatedRemaining=linkedBudget.reduce((sum,row)=>sum+numberOrZero(row.amount),0)-linkedWithdrawals.reduce((sum,row)=>sum+numberOrZero(row.amount),0);
        const remaining=direct?.balance!==null&&direct?.balance!==undefined?numberOrZero(direct.balance):calculatedRemaining;
        const days=expiryTs?Math.ceil((expiryTs-Date.now())/86400000):null;
        const status=direct?.status||(!contract.serviceType?"לא הוגדר מענה":days!==null&&days<0?"פקע":days!==null&&days<=90?"לקראת פקיעה":"בתוקף");
        return {...contract,id:contract.key,direct,serviceType:direct?.responseType||contract.serviceType,contractorName:direct?.contractorName||"",linkedBudget,linkedWithdrawals,linkedPaka,expiryTs,remaining,status};
    });
    renderShell(`<div class="entity-page maintenance-page">
        ${hero("maintenance","מענה אחזקה",state.site.name,maintenanceHeroVisual())}
        ${entityFilterBar("maintenanceFilters",{
            search:"נושא, חוזה, תיק עבודה או פק״ע",
            selects:[
                {key:"response",label:"סוג מענה",values:contracts.map(x=>x.serviceType)},
                {key:"status",label:"תוקף",values:contracts.map(x=>x.status)}
            ]
        })}
        <section class="panel compact-maintenance-panel">
            <div class="panel-head"><div><div class="panel-title">כיסוי אחזקה לפי נושא</div><div class="panel-sub">חוזים, תיקי עבודה ופק״עות מקושרות · לחץ לפרטים</div></div></div>
            <div class="maintenance-groups">
                ${["קבלני","רגינטי","קמפוס","אחר"].map(group=>{
                    const rows=contracts.filter(contract=>maintenanceGroup(contract)===group);
                    if(!rows.length)return "";
                    return `<section class="maintenance-group" data-filter-group><div class="maintenance-group-title"><strong>${group}</strong><span>${rows.length} תחומים</span></div><div class="maintenance-grid">${rows.map(maintenanceCard).join("")}</div></section>`;
                }).join("")}
            </div>
        </section>
    </div>`);
    bindRecordRows(contracts,"maintenance");
    bindEntityFilters("maintenanceFilters");
}


function serviceClass(label){

    const value =
        normalize(label);


    if(
        value.includes("חשמל") ||
        value.includes("גנרטור") ||
        value.includes("סולאר")
    )
        return "electric";


    if(
        value.includes("מים") ||
        value.includes("ביוב") ||
        value.includes("אינסטל") ||
        value.includes("בריכות")
    )
        return "water";


    if(
        value.includes("גינון") ||
        value.includes("עצים")
    )
        return "garden";


    return "";

}


/* =========================================================
   GENERIC RECORD TABLE
   ========================================================= */

function recordsTable(
    headers,
    rows,
    type
){

    if(!rows.length){

        return empty(
            "אין מידע להצגה"
        );

    }


    return `

        <div class="table-wrap">

            <table>

                <thead>

                    <tr>

                        ${
                            headers.map(
                                header => `

                                    <th>
                                        ${esc(header)}
                                    </th>

                                `
                            ).join("")
                        }

                    </tr>

                </thead>


                <tbody>

                    ${
                        rows.map(
                            row => `

                                <tr
                                    data-record-type="${type}"
                                    data-record-id="${esc(
                                        row.id
                                    )}"
                                    ${row.filter||row.search ? filterAttrs(row.filter||{},row.search||row.values.map(value=>typeof value==="object"?"":value).join(" ")) : ""}>

                                    ${
                                        row.values.map(
                                            value => `

                                                <td>
                                                    ${value&&typeof value==="object"&&Object.prototype.hasOwnProperty.call(value,"html")?value.html:esc(value)}
                                                </td>

                                            `
                                        ).join("")
                                    }

                                </tr>

                            `
                        ).join("")
                    }

                </tbody>

            </table>

        </div>

    `;

}


/* =========================================================
   RECORD DETAILS
   ========================================================= */

function bindRecordRows(
    records,
    type
){

    document
        .querySelectorAll(
            `[data-record-type="${type}"]`
        )
        .forEach(
            row => {

                row.onclick =
                    () => {

                        const record =
                            records.find(
                                item =>
                                    String(
                                        item.id ?? item.key
                                    ) ===
                                    String(
                                        row.dataset.recordId
                                    )
                            );


                        openGenericDrawer(
                            record,
                            type
                        );

                    };

            }
        );

}


function openGenericDrawer(
    record,
    type
){
    if(!record)return;
    const labels={issue:"תקלה",treatment:"טיפול",review:"ביקורת",project:"פרויקט",paka:"פקודת עבודה",budgetDetail:"פירוט תקציבי",withdrawal:"הוצאה",milestone:"אבן דרך",maintenance:"מענה אחזקה"};
    const configs={
        issue:[
            ["נושא",topicValue(record)],["סוג תקלה",record.issueType||record.type],["תת־סוג",record.subType],
            ["סטטוס",record.status],["תיאור",record.description],["סוג רשומה",record.issueKind||record.classification],
            ["דחיפות",record.priority],["רמת השבתה",record.outageLevel],["מבנה",record.buildingName],["קומה",record.floorName],["חדר",record.roomName],
            ["סוג ציוד",record.equipmentType],["מספר ציוד",record.equipmentNumber],["תאריך פתיחה",displayDate(record.createdDate||record.createdAt||record.openDate)],
            ["מועד יעד",displayDate(record.targetDate||record.dueDate||record.slaDate)],["עלות כוללת",record.totalCost?moneyShort(record.totalCost):""],["עלות תיקון מוערכת",record.unitRepairCost?moneyShort(record.unitRepairCost):""]
        ],
        treatment:[["טיפול",record.treatmentName||record.planName||record.name],["נושא",record.subjectName],["אינוונטר",record.inventoryName],["סטטוס",record.status],["תאריך יעד",displayDate(record.targetDate)],["סיום בפועל",displayDate(record.actualEndDate)],["מבנה",record.buildingName],["חדר",record.roomName]],
        review:[["סוג ביקורת",record.type],["תת־סוג",record.subType],["סטטוס",record.status],["תאריך ביקורת",displayDate(record.date)],["מבנה",record.buildingName],["קומה",record.floorName],["אינוונטר",record.inventoryName],["מספר ממצאים",record.findingsCount],["מדווח",record.appReporterName||record.systemReporterName],["סיבת דחייה",record.rejectionReason]],
        project:[["שם הפרויקט",record.name||record.projectName],["נושא",record.subjectName],["סטטוס",record.overdue?"באיחור":record.status],["אחוז ביצוע",record.progress!==undefined?`${record.progress}%`:""],["מנהל פרויקט",record.projectManagerName],["קבלן",record.contractorName],["מקור תקציבי",record.budgetSourceName],["פקודות עבודה",record.workOrders],["פקודות פתוחות",record.openWorkOrders],["אבני דרך",record.milestones],["תאריך התחלה",displayDate(record.startTs||record.startDate)],["סיום משוער",displayDate(record.estimatedEndTs||record.estimatedEndDate||record.endDate)],["תקציב משויך",record.budget!==undefined?moneyShort(record.budget):""],["הוצאות",record.spent!==undefined?moneyShort(record.spent):""],["יתרה",record.remaining!==undefined?moneyShort(record.remaining):""],["תיאור",record.description]],
        paka:[["פקודת עבודה",record.pakaNumber||record.name],["פרויקט",record.projectName],["נושא",record.subjectName],["סטטוס",record.status],["אחוז ביצוע",record.progress],["מנהל פרויקט",record.projectManagerName],["קבלן",record.contractorName],["חוזה",record.contractName],["מבנה",record.buildingName],["קומה",record.floorName],["התחלה מתוכננת",displayDate(record.plannedStartDate)],["סיום מתוכנן",displayDate(record.plannedEndDate)],["התחלה בפועל",displayDate(record.actualStartDate)],["סיום בפועל",displayDate(record.actualEndDate)],["תיאור",record.description]],
        budgetDetail:[["פרויקט",record.projectName],["נושא",record.subjectName||record.requestName],["מקור תקציבי",record.budgetSourceName],["סכום",moneyShort(record.amount)],["סטטוס אישור",record.approvalStatus],["שיטת התקשרות",record.engagementMethod],["קבלן",record.contractorName],["חוזה",record.contractTitle||record.contractName],["מספר חוזה",record.contractNumber],["תוקף חוזה",displayDate(record.contractEndDate)],["גוף דורש",record.requestingBody],["שם בקשה",record.requestName],["תאריך רישום",displayDate(record.registrationDate)],["הערות",record.notes]],
        withdrawal:[["פרויקט",record.projectName],["נושא",record.subjectName||record.description],["סכום",moneyShort(record.amount)],["סטטוס",record.status],["תאריך הזנה",displayDate(record.entryDate||record.createdDate)],["קבלן",record.contractorName],["מנהל פרויקט",record.projectManagerName],["חוזה",record.contractNumber],["אזור עבודה",record.workArea],["תיאור",record.description],["מספר חשבונית",record.invoiceNumber],["תאריך חשבונית",displayDate(record.invoiceDate)],["סכום חשבונית לפני מע״מ",record.invoiceAmountBeforeVat?moneyShort(record.invoiceAmountBeforeVat):""]],
        milestone:[["אבן דרך",record.name],["סוג",record.type],["סטטוס",record.status],["תאריך יעד",displayDate(record.targetDate)],["תאריך בפועל",displayDate(record.actualDate)],["פקודת עבודה",record.pakaName],["תיק עבודה",record.workFileName]],
        maintenance:[["נושא",record.label],["סוג מענה",record.serviceType||"לא הוגדר"],["מקור מקושר",record.sourceName],["סוג מקור",record.sourceType==="contract"?"חוזה":record.sourceType==="portfolio"?"תיק עבודה":""],["קבלן",record.contractorName],["סטטוס תוקף",record.status],["תחילת חוזה",displayDate(record.direct?.startDate)],["תאריך תוקף",displayDate(record.expiryTs)],["אחוז ניצול",record.direct?.utilization!==null&&record.direct?.utilization!==undefined?`${record.direct.utilization}%`:""],["במימוש",record.direct?.inRealization?moneyShort(record.direct.inRealization):""],["ערך יעד",record.direct?.targetValue?moneyShort(record.direct.targetValue):""],["יתרה",record.direct||record.linkedBudget?.length?moneyShort(record.remaining):""],["פירוטים תקציביים",record.linkedBudget?.length],["הוצאות",record.linkedWithdrawals?.length],["פקודות עבודה מקושרות",record.linkedPaka?.length],["פקודות עבודה",record.linkedPaka?.map(item=>item.pakaNumber||item.subjectName).filter(Boolean).join(" · ")]]
    };
    const fields=(configs[type]||[]).filter(([,value])=>value!==null&&value!==undefined&&String(value).trim()!=="");
    const title=record.description||record.name||record.inventoryName||record.pakaNumber||record.projectName||record.label||labels[type]||"פרטים";
    const topic=topicValue(record);
    const wrapper=document.createElement("div");
    wrapper.className="drawer-backdrop";
    wrapper.innerHTML=`<aside class="drawer entity-drawer">
        <div class="drawer-motif">${topicIconSvg(topic)}</div>
        <button class="drawer-close">סגירה ×</button>
        <div class="drawer-heading">${topicIcon(topic,topic)}<div><div class="drawer-sub">${esc(labels[type]||"פרטים")}</div><h2 class="drawer-title">${esc(title)}</h2></div></div>
        <div class="detail-grid">${fields.map(([label,value])=>detail(label,value)).join("")||empty("אין פרטים נוספים להצגה")}</div>
    </aside>`;
    document.body.appendChild(wrapper);
    wrapper.querySelector(".drawer-close").onclick=()=>wrapper.remove();
    wrapper.onclick=event=>{if(event.target===wrapper)wrapper.remove();};
}


/* =========================================================
   SMALL COMPONENTS
   ========================================================= */

function kpiVisual(label){
    const value=normalize(label);
    if(value.includes("איחור")||value.includes("עברו")||value.includes("פתוחות"))return {tone:"danger",icon:"!"};
    if(value.includes("קרובים")||value.includes("הימים")||value.includes("השנה"))return {tone:"cyan",icon:"◷"};
    if(value.includes("סגור")||value.includes("בוצע")||value.includes("הושלם"))return {tone:"green",icon:"✓"};
    if(value.includes("ממצא")||value.includes("נושא"))return {tone:"orange",icon:"◇"};
    if(value.includes("ביקור"))return {tone:"purple",icon:"▤"};
    if(value.includes("טיפול"))return {tone:"cyan",icon:"⌁"};
    if(value.includes("תקלה"))return {tone:"pink",icon:"△"};
    return {tone:"blue",icon:"▣"};
}

function kpiStatic(label,value){
    const visual=kpiVisual(label);
    return `<article class="kpi kpi-visual kpi-tone-${visual.tone}">
        <span class="kpi-visual-icon" aria-hidden="true">${visual.icon}</span>
        <div class="kpi-copy"><div class="kpi-label">${esc(label)}</div><div class="kpi-value">${esc(value)}</div></div>
    </article>`;
}


function detail(
    label,
    value
){

    if(
        value === null ||
        value === undefined ||
        value === ""
    )
        return "";


    return `

        <div class="detail">

            <div class="detail-label">
                ${esc(label)}
            </div>

            <div class="detail-value">
                ${esc(value)}
            </div>

        </div>

    `;

}


function empty(text){

    return `

        <div class="empty">
            ${esc(text)}
        </div>

    `;

}


/* =========================================================
   LOADER
   ========================================================= */

function renderLoader(text){

    document
        .getElementById("view")
        .innerHTML = `

            ${renderHeader()}


            <div class="loader">

                <div>

                    ${esc(text)}

                    <div class="loader-line">
                    </div>

                </div>

            </div>

        `;

}


/* =========================================================
   PARALLAX
   ========================================================= */

document.addEventListener(
    "pointermove",
    event => {

        const x =
            (
                event.clientX /
                window.innerWidth
                -
                .5
            );


        const y =
            (
                event.clientY /
                window.innerHeight
                -
                .5
            );


        document
            .querySelectorAll(
                ".ambient"
            )
            .forEach(
                (element,index) => {

                    const depth =
                        (index+1)*2;


                    element.style.transform =
                        `translate(
                            ${x*depth}px,
                            ${y*depth}px
                        )`;

                }
            );

    }
);



/* =========================================================
   SITEP V5 — NEW SOURCES + PROJECT/BUDGET/GANTT
   ========================================================= */

Object.assign(ENTITY_CONFIG,{
    projects:{entity:"e_104",siteField:"fld_1659"},
    paka:{entity:"pakas",siteField:"fld_1346.instance_id"},
    milestones:{entity:"milestones",siteField:"fld_1942.instance_id"},
    budgetDetails:{entity:"e_98",siteField:"fld_1278.instance_id"},
    withdrawals:{entity:"e_97",siteField:"fld_1503.instance_id"}
});

["projects","paka","milestones","budgetDetails","withdrawals","contracts"].forEach(
    source=>state.sourceStatus[source]="idle"
);

function siteCacheKey(siteId){
    return "siteP.siteCache.v5.inventorySubjectAndNavigation."+String(siteId||"");
}

let siteCachePersistTimer=null;
const SITE_CACHE_VERSION="v5.inventorySubjectAndNavigation";

function persistSiteCacheNow(){
    if(!state.site) return;
    if(siteCachePersistTimer){
        clearTimeout(siteCachePersistTimer);
        siteCachePersistTimer=null;
    }
    const siteId=state.site.id;
    const cache=siteCache.get(siteId);
    if(!cache) return;
    try{
        sessionStorage.setItem(siteCacheKey(siteId),JSON.stringify({
            version:SITE_CACHE_VERSION,
            savedAt:Date.now(),
            cache,
            sourceStatus:state.sourceStatus||{},
            sourceProgress:state.sourceProgress||{}
        }));
    }catch(error){
        console.warn("[SITEP] site cache persist failed",error);
    }
}

function persistSiteCache(){
    if(!state.site) return;
    if(siteCachePersistTimer) clearTimeout(siteCachePersistTimer);
    siteCachePersistTimer=setTimeout(()=>{
        siteCachePersistTimer=null;
        persistSiteCacheNow();
    },500);
}

function hydrateSiteCache(siteId){
    try{
        const raw=sessionStorage.getItem(siteCacheKey(siteId));
        if(!raw) return null;
        const snap=JSON.parse(raw);
        if(snap?.version!==SITE_CACHE_VERSION) return null;
        if(snap?.sourceStatus){
            state.sourceStatus={
                ...state.sourceStatus,
                ...snap.sourceStatus
            };
        }
        if(snap?.sourceProgress){
            state.sourceProgress={
                ...(state.sourceProgress||{}),
                ...snap.sourceProgress
            };
        }
        return snap?.cache||null;
    }catch(error){
        console.warn("[SITEP] site cache hydrate failed",error);
        return null;
    }
}

window.addEventListener("pagehide",persistSiteCacheNow);

function getCache(){
    if(!state.site) return null;
    if(!siteCache.has(state.site.id)){
        siteCache.set(state.site.id,hydrateSiteCache(state.site.id)||{
            buildings:null,floors:null,rooms:null,inventory:null,issues:null,
            reviews:null,treatments:null,projects:null,paka:null,milestones:null,
            budgetDetails:null,withdrawals:null,contracts:null
        });
    }
    const cache=siteCache.get(state.site.id);
    ["projects","paka","milestones","budgetDetails","withdrawals","contracts"].forEach(
        source=>{if(!(source in cache)) cache[source]=null;}
    );
    return cache;
}

/* Full pagination: show first result when complete; continue sequentially on full 500-page. */
// DEBUG disabled after navigation diagnosis
function debugLog(){ /* intentionally silent */ }

// =========================================================
// V10 — GLOBAL REQUEST LIMITER
// max 7 concurrent HTTP requests
// 150ms minimum between request starts (~6.67 starts/sec)
// Slow requests do NOT block later requests.
// =========================================================
const SITEP_MAX_CONCURRENT = 7;
const SITEP_MIN_START_INTERVAL_MS = 150;
const SITEP_DEFAULT_PAGE_SIZE = 500;

let sitepActiveRequests = 0;
let sitepLastRequestStartedAt = 0;
let sitepPumpTimer = null;
const sitepPendingRequests = [];
const sitepActiveControllers = new Set();
let sitepRequestGeneration = 0;

function cancelSiteBackgroundRequests(){
    sitepRequestGeneration++;

    if(sitepPumpTimer){
        clearTimeout(sitepPumpTimer);
        sitepPumpTimer = null;
    }

    /* Reject jobs that never started, so their awaiting loaders can finish cleanly. */
    while(sitepPendingRequests.length){
        const item = sitepPendingRequests.shift();
        item.reject(new DOMException("Page navigation cancelled queued request","AbortError"));
    }

    /* Abort requests already in flight. */
    sitepActiveControllers.forEach(controller=>{
        try{ controller.abort(); }catch(_){}
    });
    sitepActiveControllers.clear();
}

function pumpSiteRequests(){
    if(sitepPumpTimer){
        clearTimeout(sitepPumpTimer);
        sitepPumpTimer = null;
    }

    if(sitepActiveRequests >= SITEP_MAX_CONCURRENT || !sitepPendingRequests.length){
        return;
    }

    const elapsed = Date.now() - sitepLastRequestStartedAt;
    const wait = Math.max(0, SITEP_MIN_START_INTERVAL_MS - elapsed);

    if(wait > 0){
        sitepPumpTimer = setTimeout(pumpSiteRequests, wait);
        return;
    }

    const item = sitepPendingRequests.shift();
    sitepActiveRequests++;
    sitepLastRequestStartedAt = Date.now();

    Promise.resolve()
        .then(item.task)
        .then(item.resolve, item.reject)
        .finally(() => {
            sitepActiveRequests--;
            pumpSiteRequests();
        });

    if(sitepPendingRequests.length && sitepActiveRequests < SITEP_MAX_CONCURRENT){
        sitepPumpTimer = setTimeout(pumpSiteRequests, SITEP_MIN_START_INTERVAL_MS);
    }
}

function queueSiteRequest(task){
    const generation = sitepRequestGeneration;
    return new Promise((resolve,reject) => {
        sitepPendingRequests.push({
            generation,
            task: async ()=>{
                if(generation !== sitepRequestGeneration){
                    throw new DOMException("Stale queued request","AbortError");
                }
                return task();
            },
            resolve,
            reject
        });
        pumpSiteRequests();
    });
}

function unpackSourceResponse(json){
    if(Array.isArray(json)){
        return {
            rows: json,
            totalCount: null,
            currentPageTotalCount: json.length
        };
    }

    const rowCandidates = [
        json?.payload,
        json?.data?.instance_data,
        json?.instance_data,
        json?.data,
        json?.rows,
        json?.results
    ];

    let rows = [];

    for(const candidate of rowCandidates){
        if(Array.isArray(candidate)){
            rows = candidate;
            break;
        }
    }

    const totalCandidates = [
        json?.total_count,
        json?.info?.total_count,
        json?.data?.total_count,
        json?.meta?.total_count,
        json?.pagination?.total_count,
        json?.response?.info?.total_count
    ];

    const currentCandidates = [
        json?.current_page_total_count,
        json?.info?.current_page_total_count,
        json?.data?.current_page_total_count,
        json?.meta?.current_page_total_count,
        json?.pagination?.current_page_total_count,
        json?.response?.info?.current_page_total_count
    ];

    const totalRaw = totalCandidates.find(v => v !== undefined && v !== null && v !== "");
    const currentRaw = currentCandidates.find(v => v !== undefined && v !== null && v !== "");

    const totalCount = Number.isFinite(Number(totalRaw)) ? Number(totalRaw) : null;
    const currentPageTotalCount =
        Number.isFinite(Number(currentRaw)) ? Number(currentRaw) : rows.length;

    return {
        rows,
        totalCount,
        currentPageTotalCount
    };
}

async function fetchSource(source, skip = 0, count = SITEP_DEFAULT_PAGE_SIZE, onProgress = null){
    const config = ENTITY_CONFIG[source];

    if(!config){
        throw new Error(`Unknown source: ${source}`);
    }

    const allRows = [];
    let nextSkip = skip;
    let knownTotal = null;

    while(true){
        const requestSkip = nextSkip;

        const response = await queueSiteRequest(async () => {
            debugLog("REQUEST", source, {
                skip: requestSkip,
                count,
                siteId: state.site?.id
            });

            const controller = new AbortController();
            sitepActiveControllers.add(controller);

            try{
                return await fetch(apiUrl("/api/sites/getMore"), {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    signal: controller.signal,
                    body: JSON.stringify({
                        source,
                        siteId: String(state.site?.id || ""),
                        skip: requestSkip,
                        count
                    })
                });
            }finally{
                sitepActiveControllers.delete(controller);
            }
        });

        debugLog("RESPONSE", source, {
            status: response.status,
            ok: response.ok,
            skip: requestSkip,
            count
        });

        if(!response.ok){
            if(source === "paka" && response.status === 504 && count > 100){
                debugLog("PAKA 504 - RETRY SMALLER PAGE", source, {
                    originalCount: count,
                    retryCount: 100
                });
                return fetchSource(source, skip, 100, onProgress);
            }

            throw new Error(`Failed loading ${source} (${response.status})`);
        }

        const rawText = await response.text();

        // Empty HTTP body is a valid empty result.
        if(!rawText || !rawText.trim()){
            debugLog("EMPTY RESPONSE", source, {
                skip: requestSkip,
                loaded: allRows.length
            });
            break;
        }

        let json;

        try{
            json = JSON.parse(rawText);
        }catch(error){
            debugLog("INVALID JSON", source, {
                skip: requestSkip,
                body: rawText.slice(0,500)
            });
            throw error;
        }

        const bodyError = apiBodyError(json);
        if(bodyError){
            throw new Error(`${source}: ${bodyError}`);
        }

        const page = unpackSourceResponse(json);

        if(page.totalCount !== null){
            knownTotal = page.totalCount;
        }

        allRows.push(...page.rows);

        if(typeof onProgress==="function"){
            onProgress({
                rows:[...allRows],
                loaded:allRows.length,
                total:knownTotal
            });
        }

        debugLog("TABLE", `${source} page`, {
            skip: requestSkip,
            received: page.rows.length,
            currentPageTotalCount: page.currentPageTotalCount,
            totalCount: knownTotal,
            loaded: allRows.length
        });

        // Preferred stop condition: Origami told us the exact total.
        if(knownTotal !== null){
            if(allRows.length >= knownTotal){
                break;
            }

            // No progress although Origami says more rows exist.
            if(page.rows.length === 0){
                debugLog("PAGINATION STOP - NO PROGRESS", source, {
                    totalCount: knownTotal,
                    loaded: allRows.length
                });
                break;
            }

            nextSkip += count;
            continue;
        }

        // Backward compatibility if Node-RED currently returns only the array.
        // A short page proves there is no next page.
        if(page.rows.length < count){
            break;
        }

        nextSkip += count;
    }

    debugLog("TABLE", source, allRows);

    return allRows;
}


function moneyValue(v){return numberOrZero(v)}
function moneyShort(v){
    const n=moneyValue(v);
    if(Math.abs(n)>=1000000)return "₪"+(n/1000000).toFixed(1)+"M";
    if(Math.abs(n)>=1000)return "₪"+Math.round(n/1000)+"K";
    return "₪"+Math.round(n).toLocaleString("he-IL");
}

function budgetTotals(){
    const c=getCache();
    if(!c || sourceStatus("budgetDetails")!=="loaded" || sourceStatus("withdrawals")!=="loaded")return null;
    const approved=arr(c.budgetDetails).reduce((a,x)=>a+moneyValue(x.amount),0);
    const drawn=arr(c.withdrawals).reduce((a,x)=>a+moneyValue(x.amount),0);
    return {approved,drawn,remaining:approved-drawn};
}

function budgetSummaryCard(){
    const a=sourceStatus("budgetDetails"),b=sourceStatus("withdrawals");
    const error=a==="error"||b==="error",loading=a!=="loaded"||b!=="loaded",t=budgetTotals();
    return `
    <article class="site-source-card is-${error?"error":loading?"loading":"loaded"}" data-source-card="budget" data-go="budget">
      <div class="source-card-top"><div><div class="source-card-title">תקציב וביצוע</div><div class="source-card-description">פירוט תקציבי · הוצאות · פק״עות</div></div>${sourceSvg("budgetDetails")}</div>
      ${t?`<div class="budget-card-value">
        <div class="budget-mini"><strong>${esc(moneyShort(t.approved))}</strong><span>פירוט תקציבי</span></div>
        <div class="budget-mini"><strong>${esc(moneyShort(t.drawn))}</strong><span>הוצאות</span></div>
        <div class="budget-mini"><strong>${esc(moneyShort(t.remaining))}</strong><span>יתרה</span></div>
      </div>`:`<div class="source-card-value loading-value">${error?"שגיאה":"טוען…"}</div>`}
      <div class="source-card-status"><span class="source-card-status-dot"></span><span>${error?"שגיאה בטעינה":loading?"טוען נתוני תקציב…":"הטעינה הושלמה"}</span></div>
    </article>`;
}

function firstDefined(o,keys){for(const k of keys){const v=o?o[k]:null;if(v!==null&&v!==undefined&&v!=="")return v}return null}
function epochMs(v){
    if(v===null||v===undefined||v==="")return null;
    if(typeof v==="number")return v<100000000000?v*1000:v;
    if(typeof v==="object"){if(v.timestamp!==undefined)return epochMs(v.timestamp);if(v.text)return epochMs(v.text)}
    const x=String(v).trim();
    if(/^\d{9,13}$/.test(x))return epochMs(Number(x));
    const m=x.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if(m)return new Date(+m[3],+m[2]-1,+m[1]).getTime();
    const p=Date.parse(x);return Number.isFinite(p)?p:null;
}
function itemDate(x,keys){return epochMs(firstDefined(x,keys))}

let scheduleIncludeIssues=false;

function timelineData({includeIssues=scheduleIncludeIssues}={}){
    const c=getCache();if(!c)return [];
    const r=[];
    arr(c.projects).forEach(x=>{const a=itemDate(x,["startTs","startDate"]),b=itemDate(x,["estimatedEndTs","estimatedEndDate","endTs","endDate"]);if(a||b)r.push({type:"project",label:x.name||x.projectName||"פרויקט",start:a||b,end:b||a,raw:x})});
    arr(c.paka).forEach(x=>{const a=itemDate(x,["plannedStartTs","plannedStartDate","actualStartTs","actualStartDate"]),b=itemDate(x,["plannedEndTs","plannedEndDate","actualEndTs","actualEndDate"]);if(a||b)r.push({type:"paka",label:x.pakaNumber||x.subjectName||"פק״ע",start:a||b,end:b||a,raw:x})});
    arr(c.treatments).forEach(x=>{const a=itemDate(x,["plannedStartTs","plannedStartDate","startTs","startDate","targetTs","targetDate","dateTs","date"]),b=itemDate(x,["plannedEndTs","plannedEndDate","endTs","endDate"]);if(a||b)r.push({type:"treatment",label:x.name||x.treatmentName||x.subjectName||"טיפול",start:a||b,end:b||a,raw:x})});
    arr(c.milestones).forEach(x=>{const a=itemDate(x,["targetTs","targetDate","actualTs","actualDate"]);if(a)r.push({type:"milestone",label:x.name||x.type||"אבן דרך",start:a,end:a,raw:x})});
    arr(c.reviews).forEach(x=>{const a=itemDate(x,["dateTs","date","plannedDateTs","plannedDate","targetTs","targetDate"]);if(a)r.push({type:"review",label:x.type||x.name||"ביקורת",start:a,end:a,raw:x})});
    if(includeIssues)arr(c.issues).filter(x=>!isClosedIssue(x)).forEach(x=>{const a=itemDate(x,["openTs","openDateTs","createdTs","createdAt","dateTs","date"]),b=itemDate(x,["targetTs","targetDate","dueTs","dueDate"]);if(a||b)r.push({type:"issue",label:x.name||x.title||x.description||"תקלה",start:a||b,end:b||a,raw:x})});
    return r;
}
function monthStart(d){return new Date(d.getFullYear(),d.getMonth(),1)}
function addMonths(d,n){return new Date(d.getFullYear(),d.getMonth()+n,1)}
function timelineWindow(){const n=new Date();return{start:addMonths(monthStart(n),-3).getTime(),end:addMonths(monthStart(n),10).getTime()}}
function timelinePct(t,a,b){return 100-Math.max(0,Math.min(100,(t-a)/(b-a)*100))}
function timelineReady(){
    const sources=["projects","paka","milestones","treatments","reviews"];
    if(scheduleIncludeIssues)sources.push("issues");
    return sources.every(x=>["loaded","error"].includes(sourceStatus(x)));
}

function scheduleIssuesToggle(){
    return `<div class="schedule-options"><label class="schedule-toggle"><input id="scheduleIssuesToggle" type="checkbox" ${scheduleIncludeIssues?"checked":""}><span aria-hidden="true"></span><strong>הצג גם תקלות</strong><small>כבוי כברירת מחדל</small></label></div>`;
}

function siteTimelinePanel(withFilters=false){
    if(!timelineReady())return `<section class="panel timeline-panel"><div class="panel-head"><div><div class="panel-title">תכנית פעילות המחנה</div><div class="panel-sub">פרויקטים · פק״עות · אבני דרך · טיפולים · ביקורות${scheduleIncludeIssues?" · תקלות":""}</div></div></div>${withFilters?scheduleIssuesToggle():""}<div class="timeline-empty">טוען את ציר הפעילות…<div class="loader-line"></div></div></section>`;
    const w=timelineWindow(),data=timelineData().filter(x=>x.end>=w.start&&x.start<=w.end).sort((a,b)=>a.start-b.start);
    const months=[];for(let d=new Date(w.start);d.getTime()<w.end;d=addMonths(d,1))months.push(new Date(d));
    const today=timelinePct(Date.now(),w.start,w.end);
    const typeLabel={project:"פרויקט",paka:"פקודת עבודה",treatment:"טיפול",milestone:"אבן דרך",review:"ביקורת",issue:"תקלה"};
    return `<section class="panel timeline-panel">
      <div class="panel-head"><div><div class="panel-title">תכנית פעילות המחנה</div><div class="panel-sub">3 חודשים אחורה · היום · 9 חודשים קדימה</div></div><span class="header-chip">${data.length} פריטים בטווח</span></div>
       ${withFilters?scheduleIssuesToggle()+entityFilterBar("scheduleFilters",{search:"שם פעילות, פרויקט או סטטוס",selects:[{key:"type",label:"סוג פעילות",values:data.map(x=>typeLabel[x.type])},{key:"status",label:"סטטוס",values:data.map(x=>x.raw?.status)}]}):""}
      <div class="timeline-wrap"><div class="timeline">
        <div class="timeline-head"><div class="timeline-label">פעילות</div><div class="timeline-track">
          ${months.map(m=>`<span class="timeline-month" style="left:${timelinePct(m.getTime(),w.start,w.end)}%">${esc(m.toLocaleDateString("he-IL",{month:"short",year:"2-digit"}))}</span>`).join("")}
          <span class="timeline-today" style="left:${today}%"></span>
        </div></div>
        ${data.map((x,i)=>{
            const p1=timelinePct(Math.max(x.start,w.start),w.start,w.end),p2=timelinePct(Math.min(Math.max(x.end,x.start),w.end),w.start,w.end);
            const l=Math.min(p1,p2),width=Math.max(.55,Math.abs(p2-p1));
            const point=x.type==="milestone"||x.type==="review";
            return `<div class="timeline-row" ${withFilters?filterAttrs({type:typeLabel[x.type],status:x.raw?.status},[x.label,typeLabel[x.type],x.raw?.status,x.raw?.projectName,x.raw?.subjectName].join(" ")):""}><div class="timeline-label"><span class="timeline-topic-icon">${topicIcon(x.raw?.subjectName||typeLabel[x.type],typeLabel[x.type])}</span><strong>${esc(x.label)}</strong><br>${esc(typeLabel[x.type])}</div><div class="timeline-track"><span class="timeline-today" style="left:${today}%"></span>${point?`<span class="timeline-point ${x.type}" style="left:${p1}%" data-timeline-index="${i}"></span>`:`<span class="timeline-bar ${x.type}" style="left:${l}%;width:${width}%" data-timeline-index="${i}">${esc(x.label)}</span>`}</div></div>`;
        }).join("")||`<div class="timeline-empty">אין פעילויות בטווח הזמן הנוכחי</div>`}
        <div class="timeline-legend"><span><i class="legend-dot legend-project"></i>פרויקט</span><span><i class="legend-dot legend-paka"></i>פק״ע</span><span><i class="legend-dot legend-milestone"></i>אבן דרך</span><span><i class="legend-dot legend-treatment"></i>טיפול</span><span><i class="legend-dot legend-review"></i>ביקורת</span>${scheduleIncludeIssues?`<span><i class="legend-dot legend-issue"></i>תקלה</span>`:""}</div>
      </div></div>
    </section>`;
}

function bindTimelineClicks(){
    const w=timelineWindow(),data=timelineData().filter(x=>x.end>=w.start&&x.start<=w.end).sort((a,b)=>a.start-b.start);
    document.querySelectorAll("[data-timeline-index]").forEach(el=>el.onclick=e=>{e.stopPropagation();const x=data[+el.dataset.timelineIndex];if(x)openGenericDrawer(x.raw,x.type)});
}

function bindScheduleOptions(){
    const toggle=document.getElementById("scheduleIssuesToggle");
    if(!toggle)return;
    toggle.addEventListener("change",()=>{
        scheduleIncludeIssues=toggle.checked;
        renderSiteSchedule();
    });
}

const _sourceSvgV4=sourceSvg;
sourceSvg=function(source){
    if(source==="projects")return `<svg class="source-card-svg" viewBox="0 0 64 64" fill="none"><path d="M10 51h44M16 51V27l16-10 16 10v24M23 34h7m5 0h7M23 42h7m5 0h7" stroke="currentColor" stroke-width="2"/></svg>`;
    if(source==="paka")return `<svg class="source-card-svg" viewBox="0 0 64 64" fill="none"><rect x="14" y="12" width="36" height="42" rx="3" stroke="currentColor" stroke-width="2"/><path d="M22 23h20M22 31h20M39 42l4 4 8-10" stroke="currentColor" stroke-width="2"/></svg>`;
    if(source==="budgetDetails")return `<svg class="source-card-svg" viewBox="0 0 64 64" fill="none"><path d="M12 48h40M17 43V29m10 14V20m10 23V25m10 18V15" stroke="currentColor" stroke-width="2.2"/></svg>`;
    return _sourceSvgV4(source);
};


function ensureBrandFloatLayer(){
    if(document.querySelector(".brand-float-layer"))return;
    const layer=document.createElement("div");
    layer.className="brand-float-layer construction-motif-layer";

    const colors=["#4db6c2","#6caac5","#8ea8c4","#76b5aa","#a9a4c5","#c6a7b8","#d0aa86","#79b7b1"];
    const rand=n=>{
      const x=Math.sin(n*9283.771+17.13)*43758.5453;
      return x-Math.floor(x);
    };

    for(let i=0;i<100;i++){
      const cube=document.createElement("span");
      cube.className="brand-float brand-cube";
      const color=colors[i%colors.length];

      const edge=i%4;
      let sx,sy,ex,ey;
      if(edge===0){sx=-14-rand(i)*20;sy=-10+rand(i+1)*120;ex=108+rand(i+2)*24;ey=-10+rand(i+3)*120}
      if(edge===1){sx=108+rand(i)*22;sy=-10+rand(i+1)*120;ex=-12-rand(i+2)*24;ey=-10+rand(i+3)*120}
      if(edge===2){sx=-10+rand(i)*120;sy=-16-rand(i+1)*20;ex=-10+rand(i+2)*120;ey=108+rand(i+3)*24}
      if(edge===3){sx=-10+rand(i)*120;sy=108+rand(i+1)*24;ex=-10+rand(i+2)*120;ey=-16-rand(i+3)*20}

      const depth=i%6===0;
      const s0=.38+rand(i+4)*1.05;
      const s1=depth?Math.max(.14,s0*(.24+rand(i+5)*.18)):(.38+rand(i+5)*1.05);
      const opacity=.30+rand(i+6)*.40; // 30%–70%
      const size=16+Math.round(rand(i+7)*59); // 16–75px; max 150% of previous 50px
      const dur=55+rand(i+8)*80; // calmer 55–135s traversal

      cube.style.setProperty("--sx",sx+"vw");
      cube.style.setProperty("--sy",sy+"vh");
      cube.style.setProperty("--ex",ex+"vw");
      cube.style.setProperty("--ey",ey+"vh");
      cube.style.setProperty("--s0",s0);
      cube.style.setProperty("--s1",s1);
      cube.style.setProperty("--cube-opacity",opacity.toFixed(2));
      cube.style.setProperty("--cube-color",color);
      cube.style.width=size+"px";
      cube.style.height=size+"px";
      cube.style.animationDuration=dur+"s";
      cube.style.animationDelay=(-rand(i+9)*dur)+"s";
      layer.appendChild(cube);
    }
    document.body.prepend(layer);
}
function clampPct(v){return Math.max(0,Math.min(100,Math.round(Number(v)||0)))}
function parseProgress(v){
    if(v===null||v===undefined)return 0;
    const n=parseFloat(String(v).replace("%","").replace(",","."));
    return Number.isFinite(n)?clampPct(n):0;
}
function siteMetrics(){
    const c=getCache()||{};
    const buildings=arr(c.buildings),rooms=arr(c.rooms),inventory=arr(c.inventory),issues=arr(c.issues),
          projects=arr(c.projects),paka=arr(c.paka),milestones=arr(c.milestones),
          treatments=arr(c.treatments),reviews=arr(c.reviews);
    const openIssues=issues.filter(x=>!isClosedIssue(x));
    const activePaka=paka.filter(x=>isPakaActive(x.status));
    const avgProgress=paka.length?Math.round(paka.reduce((a,x)=>a+parseProgress(x.progress),0)/paka.length):0;
    const bt=budgetTotals()||{approved:0,drawn:0,remaining:0};
    const readinessDetails=calculateSiteReadiness();
    const readiness=readinessDetails?.status==="loaded"?clampPct(readinessDetails.percent):null;
    const execution=paka.length?avgProgress:null;
    const budget=bt.approved>0?clampPct(bt.drawn/bt.approved*100):null;
    const now=Date.now();
    const yearStart=new Date(new Date().getFullYear(),0,1).getTime();
    const nextYearStart=new Date(new Date().getFullYear()+1,0,1).getTime();
    const completedTreatmentStatuses=new Set(["בוצע","הושלם","הושלמה","סגור","סגורה"]);
    const treatmentCompletedThisYear=treatments.filter(x=>{
      const completed=itemDate(x,["actualEndTs","actualEndDate"]);
      return completed!==null&&completed>=yearStart&&completed<nextYearStart;
    }).length;
    const treatmentOverdue=treatments.filter(x=>{
      const target=itemDate(x,["targetTs","targetDate","estimatedEndTs","estimatedEndDate"]);
      return target!==null&&target<now&&!completedTreatmentStatuses.has(String(x.status||"").trim());
    }).length;
    const treatmentDue14=treatments.filter(x=>{
      const target=itemDate(x,["targetTs","targetDate","estimatedEndTs","estimatedEndDate"]);
      return target!==null&&target>=now&&target<=now+14*86400000;
    }).length;
    return {buildings,rooms,inventory,issues,openIssues,projects,paka,activePaka,milestones,treatments,reviews,avgProgress,bt,readiness,readinessDetails,execution,budget,treatmentCompletedThisYear,treatmentOverdue,treatmentDue14};
}
function gauge(label,value,color,sub,go){
    const available=Number.isFinite(Number(value));
    return `<div class="pulse-gauge ${available?"":"is-missing"}" ${go?`data-go="${go}"`:""}>
      <div class="pulse-ring" style="--p:${available?clampPct(value):0};--c:${color}"><strong>${available?clampPct(value)+"%":"—"}</strong></div>
      <b>${esc(label)}</b><small>${esc(sub||"")}</small>
    </div>`;
}

function pulseFactIcon(type){
    const icons={
      readiness:`<path d="M12 3 4.5 6v5.2c0 4.4 3 8.3 7.5 9.8 4.5-1.5 7.5-5.4 7.5-9.8V6L12 3Z"/><path d="m8.5 12 2.2 2.2 4.8-5"/>`,
      project:`<path d="M4 20V8l8-4 8 4v12M8 12h3m2 0h3M8 16h3m2 0h3"/>`,
      work:`<path d="m5 19 6.5-6.5M14 5l5 5M13 6l5 5M4 20l3.5-.8L5 16.5 4 20Z"/>`,
      check:`<path d="M5 12.5 9.2 17 19 7"/>`,
      chart:`<path d="M4 20V10m5 10V5m5 15v-7m5 7V8"/>`,
      budget:`<path d="M4 7h16v12H4zM4 10h16M8 15h4"/>`,
      expense:`<path d="M7 3h10v18l-2-1.5L12 21l-3-1.5L7 21V3Zm3 5h4m-4 4h4m-4 4h3"/>`,
      balance:`<path d="M4 7h16M12 4v16M7 7l-3 6h6L7 7Zm10 0-3 6h6l-3-6Z"/>`,
      calendar:`<path d="M5 5h14v15H5zM8 3v4m8-4v4M5 9h14m-10 4h2m3 0h2m-7 3h2"/>`,
      overdue:`<circle cx="12" cy="12" r="8"/><path d="M12 7v6l4 2"/>`,
      settings:`<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6 1.7 1.7 0 0 0 10 3V2.8h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"/>`
    };
    return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icons[type]||icons.chart}</svg>`;
}

function pulseFact(label,value,go="",tone="cyan",icon="chart"){
    return `<button type="button" class="pulse-fact tone-${tone}" ${go?`data-go="${go}"`:""}><span class="pulse-fact-icon">${pulseFactIcon(icon)}</span><span class="pulse-fact-copy"><strong>${esc(value??"—")}</strong><span>${esc(label)}</span></span></button>`;
}

function sitePulseRows(m){
    const readinessCategories=m.readinessDetails?.status==="loaded"?arr(m.readinessDetails.categories):[];
    return `<div class="pulse-rows">
      <div class="pulse-row"><div class="pulse-row-title">כשירות</div><div class="pulse-row-body pulse-readiness">${gauge("כשירות כללית",m.readiness,"#2ba99a","נוסחת הכשירות הקיימת","inventory")}<div class="pulse-facts">${readinessCategories.map((x,i)=>pulseFact(x.name,x.percent===null?"—":x.percent+"%","inventory",["green","cyan","purple","pink"][i%4],"readiness")).join("")||pulseFact("קטגוריות","ממתין לנתונים","inventory","green","readiness")}</div></div></div>
      <div class="pulse-row"><div class="pulse-row-title">פרויקטים ופקודות עבודה</div><div class="pulse-facts">${pulseFact("פרויקטים",m.projects.length,"projects","purple","project")}${pulseFact("פק״עות פעילות",m.activePaka.length,"paka","orange","work")}${pulseFact("פק״עות סגורות",m.paka.length-m.activePaka.length,"paka","green","check")}${pulseFact("ביצוע ממוצע",m.execution===null?"—":m.execution+"%","paka","cyan","chart")}</div></div>
      <div class="pulse-row"><div class="pulse-row-title">תקציב והוצאות</div><div class="pulse-facts">${pulseFact("תקציב מאושר",moneyShort(m.bt.approved),"budget","purple","budget")}${pulseFact("הוצאות",moneyShort(m.bt.drawn),"budget","pink","expense")}${pulseFact("יתרה",moneyShort(m.bt.remaining),"budget","green","balance")}</div></div>
      <div class="pulse-row"><div class="pulse-row-title">טיפולים</div><div class="pulse-facts">${pulseFact("בוצעו השנה",m.treatmentCompletedThisYear,"treatments","green","check")}${pulseFact("באיחור",m.treatmentOverdue,"treatments","pink","overdue")}${pulseFact("ב־14 הימים הקרובים",m.treatmentDue14,"treatments","cyan","calendar")}</div></div>
    </div>`;
}

function siteDetailsPanel(){
    const site=state.site||{};
    const rows=[
      ["שם האתר",site.name],["MK",site.mk],["מספר סידורי",site.serial],
      ["פיקוד",site.pikudName],["אוגדה",site.ugdaName],["אזור",site.areaName],
      ["סוג אתר",site.type],["אופי",site.character],["מענה שוטף",site.shotef],
      ["אחזקה מקיפה",site.maintenance],["שיוך",site.relation]
    ].filter(([,value])=>value!==null&&value!==undefined&&String(value).trim()!=="");
    return `<section class="command-panel site-details-panel"><div class="command-head"><div><div class="command-title">פרטי המחנה</div></div></div><div class="site-details-grid">${rows.map(([label,value])=>`<div><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join("")}</div></section>`;
}

function siteMapImageFileId(site=state.site){
    const image=site?.image;
    const fileId=typeof image==="object"
      ? String(image?.file_id||image?.fileId||image?.id||"").trim()
      : String(image||"").trim();
    return /^[a-f0-9]{24}$/i.test(fileId)?fileId:"";
}

function siteMapImageKey(site=state.site){
    const siteId=String(site?.id||"").trim();
    const fileId=siteMapImageFileId(site);
    return /^[a-f0-9]{24}$/i.test(siteId)&&fileId?`${siteId}:${fileId}`:"";
}

function siteMapImageUrl(site=state.site){
    const siteId=String(site?.id||"").trim();
    const fileId=siteMapImageFileId(site);
    const imageKey=siteMapImageKey(site);
    if(!imageKey||state.siteImageFailedKey===imageKey)return "";
    return apiUrl(`/api/sites/${encodeURIComponent(siteId)}/image?v=${encodeURIComponent(fileId)}`);
}

function siteLayoutPath(siteId){
    return apiUrl(`/api/sites/${encodeURIComponent(String(siteId||""))}/layout`);
}

async function loadSiteLayout(siteId){
    const id=String(siteId||"");
    if(!/^[a-f0-9]{24}$/i.test(id))return;
    try{
      const response=await fetch(siteLayoutPath(id),{cache:"no-store"});
      if(!response.ok)throw new Error("layout HTTP "+response.status);
      const body=await response.json();
      if(String(state.site?.id||"")!==id)return;
      state.siteLayout={
        siteId:id,
        positions:body?.positions&&typeof body.positions==="object"?body.positions:{},
        systemPositions:body?.systemPositions&&typeof body.systemPositions==="object"?body.systemPositions:{},
        status:"loaded",
        updatedAt:body?.updatedAt||null,
        error:""
      };
    }catch(error){
      if(String(state.site?.id||"")!==id)return;
      console.warn("[SITE MAP] layout load failed",error);
      state.siteLayout={siteId:id,positions:{},systemPositions:{},status:"error",updatedAt:null,error:"לא ניתן היה לטעון מיקומים"};
    }
    if(state.screen==="site")safeRenderSiteDashboard("site layout loaded");
}

async function saveSiteLayout(positions,systemPositions){
    const siteId=String(state.site?.id||"");
    const response=await fetch(siteLayoutPath(siteId),{
      method:"PUT",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({positions,systemPositions})
    });
    const body=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(body?.error?.message||"שמירת המיקומים נכשלה");
    state.siteLayout={siteId,positions:body.positions||{},systemPositions:body.systemPositions||{},status:"loaded",updatedAt:body.updatedAt||null,error:""};
    return state.siteLayout;
}

function buildingName(building){
    const clean=v=>v!==undefined&&v!==null&&String(v).trim()!=="" ? String(v).trim() : "";
    return (
      clean(building.name) ||
      clean(building.buildingName) ||
      clean(building.structureName) ||
      clean(building.title) ||
      clean(building.label) ||
      clean(building.text)
    );
}
function buildingNumber(building){
    const clean=v=>v!==undefined&&v!==null&&String(v).trim()!=="" ? String(v).trim() : "";
    return (
      clean(building.number) ||
      clean(building.buildingNumber) ||
      clean(building.structureNumber) ||
      clean(building.code) ||
      clean(building.assetNumber)
    );
}
function mapAssetToken(value){
    return normalize(value)
      .replace(/[\s\/\\]+/g,"_")
      .replace(/[^a-z0-9_\-\u0590-\u05ff]+/g,"")
      .replace(/_+/g,"_")
      .replace(/^_+|_+$/g,"");
}
function mappedBuildingAsset(building){
    const text=normalize(building?.buildingType||building?.type||building?.purpose);
    if(/אנטנ|תקשורת|antenna|communication/.test(text))return "antenna";
    if(/מרפא|רפוא|medical|clinic/.test(text))return "medical";
    if(/מנחת|נחיתה|landing|helipad/.test(text))return "landing";
    if(/ספורט|כושר|sports|gym/.test(text))return "sports";
    if(/שער|ש\.ג|checkpoint|gate/.test(text))return "gate";
    if(/דלק|תדלוק|fuel/.test(text))return "fuel";
    if(/חדר אוכל|מטבח|dining|kitchen/.test(text))return "dining_room";
    if(/האנגר|hangar/.test(text))return "hangar";
    if(/מחסן.*(מתחם|קומפלקס)|warehouse complex/.test(text))return "warehouse_complex";
    if(/מוסך.*(מתחם|קומפלקס)|garage complex/.test(text))return "garage_complex";
    if(/מחסן|warehouse|storage/.test(text))return "warehouse";
    if(/מגדל|tower/.test(text))return "tower";
    if(/רכבת|ארוך|long/.test(text))return "long-building";
    if(/מוסך|garage/.test(text))return "garage";
    if(/סדנ|workshop/.test(text))return "workshop";
    if(/גדול|large/.test(text))return "large-building";
    if(/קטן|small/.test(text))return "small-building";
    return "";
}
function mapBuildingAssetUrl(building){
    const type=mapAssetToken(building?.buildingType||building?.type);
    const roof=mapAssetToken(building?.roofType);
    const mapped=mappedBuildingAsset(building);
    return firstAssetUrl([
      type&&roof?`building_${type}_${roof}`:"",
      type?`building_${type}`:"",
      mapped?`building_${mapped}`:"",
      "building_generic"
    ].filter(Boolean));
}
function mapSystemAssetUrl(system){
    const kind=topicKind(inventorySubject(system));
    const subject=mapAssetToken(inventorySubject(system));
    /* These keys are the contract for the dedicated system illustrations that
       will be added later. Today the preview falls back to the topic SVG. */
    return firstAssetUrl([
      `system_${kind}`,
      `electromechanical_${kind}`,
      subject?`system_${subject}`:"",
      subject?`electromechanical_${subject}`:"",
      "system_generic",
      "electromechanical_generic"
    ].filter(Boolean));
}
function buildingLabel(building,index){
    /* These are display fields only. Never use record id as a visible building name. */
    const name=buildingName(building);
    const number=buildingNumber(building);

    if(name && number && !name.includes(number)) return `${name} · ${number}`;
    if(name) return name;
    if(number) return `מבנה ${number}`;
    return "מבנה ללא שם";
}
function buildingComplexKey(building){
    return String(
      building.complexId||building.compoundId||building.campusComplexId||
      building.complexName||building.compoundName||building.campusComplexName||
      building.complex||building.compound||""
    ).trim();
}
function buildingComplexLabel(building){
    return String(
      building.complexName||building.compoundName||building.campusComplexName||
      building.complex||building.compound||""
    ).trim();
}
function stableHash(value){
    let h=2166136261;
    const text=String(value??"");
    for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,16777619)}
    return Math.abs(h>>>0);
}
function buildingArchetype(building,index){
    const types=["tower7","multi","warehouse","hangar","tile","mid","antenna","dish"];
    return types[stableHash(building.id||building.number||building.name||index)%types.length];
}
function buildingGroundY(type){
    /* Lowest visible ground vertex of each archetype in its own SVG coordinates.
       Placement Y now means "ground line", not top-left of the drawing. */
    return {
      tower7:113,
      multi:90,
      warehouse:95,
      hangar:95,
      tile:89,
      mid:88,
      antenna:85,
      dish:85
    }[type] || 90;
}
function isoBuildingSvg(building,index,x,y,scale){
    const type=buildingArchetype(building,index);
    const id=esc(building.id);
    const label=esc(buildingLabel(building,index));
    const cache=getCache()||{};
    const rooms=arr(cache.rooms).filter(r=>String(r.buildingId)===String(building.id)).length;
    const floors=arr(cache.floors).filter(f=>String(f.buildingId)===String(building.id)).length;
    const issues=arr(cache.issues).filter(i=>String(i.buildingId||i.structureId||"")===String(building.id) && !isClosedIssue(i)).length;
    const paka=arr(cache.paka).filter(p=>String(p.buildingId||"")===String(building.id) && isPakaActive(p.status)).length;
    const marker=issues>0?"issue":(paka>0?"work":"ok");
    const markerColor=marker==="issue"?"#ee5662":marker==="work"?"#f2a62f":"#31a58d";

    let shape="";
    if(type==="tower7"){
      const floorLines=[0,1,2,3,4,5,6].map(r=>`<path d="M8 ${25+r*10}l11 5v6l-11-5zm17 7 11 5v6l-11-5z"/>`).join("");
      shape=`<path d="M0 13l31-13 39 15-31 15z" class="roof"/>
             <path d="M0 13v82l39 18V30z" class="front"/>
             <path d="M39 30l31-15v82l-31 16z" class="side"/>
             <g class="windows">${floorLines}</g>
             <path d="M54 29v61M61 26v61" stroke="#b9d8e3" stroke-width="1"/>`;
    }else if(type==="multi"){
      shape=`<path d="M0 20l32-14 40 14-32 16z" class="roof"/>
             <path d="M0 20v52l40 18V36z" class="front"/>
             <path d="M40 36l32-16v52L40 90z" class="side"/>
             <g class="windows">${[0,1,2].map(r=>`<path d="M8 ${35+r*15}l8 4v7l-8-4zm14 6 8 4v7l-8-4z"/>`).join("")}</g>`;
    }else if(type==="warehouse"){
      shape=`<path d="M0 32l36-16 54 20-39 18z" class="roof"/>
             <path d="M0 32v34l51 22V54z" class="front"/>
             <path d="M51 54l39-18v34L51 88z" class="side"/>
             <path d="M14 52l20 9v20l-20-9z" class="door"/>`;
    }else if(type==="hangar"){
      shape=`<path d="M0 43Q24 5 50 30l40 18-39 20z" class="roof"/>
             <path d="M0 43v30l51 22V68z" class="front"/>
             <path d="M51 68l39-20v30L51 95z" class="side"/>
             <path d="M10 56l31 13v20L10 76z" class="door"/>`;
    }else if(type==="tile"){
      shape=`<path d="M0 39l35-25 49 19-34 28z" fill="#e7a37b" stroke="#b9785d"/>
             <path d="M0 39v29l50 21V61z" class="front"/>
             <path d="M50 61l34-28v31L50 89z" class="side"/>
             <path d="M11 55l10 4v11l-10-4zm18 7 10 4v11l-10-4z" class="windows"/>`;
    }else if(type==="mid"){
      shape=`<path d="M0 27l33-15 43 17-35 17z" class="roof"/>
             <path d="M0 27v43l41 18V46z" class="front"/>
             <path d="M41 46l35-17v43L41 88z" class="side"/>
             <g class="windows"><path d="M9 42l9 4v8l-9-4zm15 7 9 4v8l-9-4zm-15 11 9 4v8l-9-4zm15 7 9 4v8l-9-4z"/></g>`;
    }else if(type==="antenna"){
      shape=`<path d="M0 34l30-14 40 16-31 15z" class="roof"/>
             <path d="M0 34v34l39 17V51z" class="front"/><path d="M39 51l31-15v34L39 85z" class="side"/>
             <path d="M38 34V2m-8 13h16M34 8l4-6 4 6" fill="none" stroke="#177ea5" stroke-width="2"/>`;
    }else{
      shape=`<path d="M0 34l30-14 40 16-31 15z" class="roof"/>
             <path d="M0 34v34l39 17V51z" class="front"/><path d="M39 51l31-15v34L39 85z" class="side"/>
             <path d="M39 28V8" stroke="#177ea5" stroke-width="2"/><ellipse cx="47" cy="8" rx="11" ry="5" transform="rotate(-25 47 8)" fill="#d9edf4" stroke="#177ea5"/><path d="M47 8l-8 9" stroke="#177ea5"/>`;
    }

    const groundY=buildingGroundY(type);
    const drawY=y-groundY*scale;
    return `<g class="map-building real-building" data-building-id="${id}" data-building-label="${label}" data-building-rooms="${rooms}" data-building-floors="${floors}" data-building-issues="${issues}" data-building-paka="${paka}" data-map-x="${x}" data-map-y="${y}" data-map-scale="${scale}" data-ground-y="${groundY}" transform="translate(${x} ${drawY}) scale(${scale})">
      <title>${label}</title>
      ${shape}
      <circle cx="73" cy="8" r="7" fill="${markerColor}" stroke="#fff" stroke-width="2"/>
      <rect class="building-hitbox" x="-8" y="-22" width="112" height="145" rx="6" fill="transparent"/>
    </g>`;
}
function cypressSvg(x,y,scale=1){
    return `<g class="cypress" transform="translate(${x} ${y}) scale(${scale})">
      <path d="M0 24v13" stroke="#7d6b54" stroke-width="2"/>
      <path d="M0 0C-10 10-9 25 0 31C9 25 10 10 0 0Z" fill="#78ad82" stroke="#5d936a"/>
      <path d="M0 6C-5 13-5 21 0 25" fill="none" stroke="#9bc5a1" stroke-width="1.3"/>
    </g>`;
}

function photoCampusSvg(m,imageUrl){
    const buildings=arr(m?.buildings);
    const cache=getCache()||{};
    const positions=state.siteLayout?.siteId===String(state.site?.id||"")
      ? (state.siteLayout.positions||{})
      : {};
    const systemPositions=state.siteLayout?.siteId===String(state.site?.id||"")
      ? (state.siteLayout.systemPositions||{})
      : {};
    const W=1080,H=500;
    const count=Math.max(1,buildings.length);
    const columns=Math.max(1,Math.ceil(Math.sqrt(count*1.7)));
    const rows=Math.max(1,Math.ceil(count/columns));
    const placed=buildings.map((building,index)=>{
      const saved=positions[String(building.id||"")];
      const column=index%columns;
      const row=Math.floor(index/columns);
      const defaultX=columns===1?45:7+(column/(columns-1))*82;
      const defaultY=rows===1?66:24+(row/(rows-1))*66;
      const xPct=Number.isFinite(Number(saved?.x))?Number(saved.x):defaultX;
      const yPct=Number.isFinite(Number(saved?.y))?Number(saved.y):defaultY;
      return {
        building,index,xPct,yPct,
        x:W*xPct/100,
        y:H*yPct/100,
        scale:.78
      };
    }).sort((a,b)=>(a.y-b.y)||(a.x-b.x));

    const placementByBuildingId=new Map(placed.map(item=>[String(item.building?.id||""),item]));
    const systemGroups=new Map();
    const unlinkedSystems=[];
    arr(cache.inventory).filter(isElectromechanicalSystem).forEach(system=>{
      if(!/^[a-f0-9]{24}$/i.test(String(system?.id||"")))return;
      const building=linkedBuildingForSystem(system,buildings);
      const placement=building?placementByBuildingId.get(String(building.id||"")):null;
      if(!building||!placement){
        unlinkedSystems.push({system,building:null,placement:null});
        return;
      }
      const key=String(building.id||"");
      if(!systemGroups.has(key))systemGroups.set(key,[]);
      systemGroups.get(key).push({system,building,placement});
    });
    const offsetSlots=[
      {x:38,y:-30},{x:-40,y:-24},{x:40,y:30},{x:-42,y:32},
      {x:0,y:-46},{x:0,y:48},{x:58,y:0},{x:-60,y:0}
    ];
    const placedSystems=[];
    systemGroups.forEach(group=>group.forEach((entry,index)=>{
      const saved=systemPositions[String(entry.system.id||"")];
      const slot=offsetSlots[index%offsetSlots.length];
      const ring=Math.floor(index/offsetSlots.length)+1;
      const defaultX=entry.placement.x+slot.x*ring;
      const defaultY=entry.placement.y+slot.y*ring;
      const xPct=Number.isFinite(Number(saved?.x))?Number(saved.x):Math.max(2,Math.min(98,defaultX/W*100));
      const yPct=Number.isFinite(Number(saved?.y))?Number(saved.y):Math.max(4,Math.min(96,defaultY/H*100));
      placedSystems.push({...entry,index,xPct,yPct,x:W*xPct/100,y:H*yPct/100});
    }));
    const unlinkedColumns=Math.max(1,Math.min(11,Math.ceil(Math.sqrt(Math.max(1,unlinkedSystems.length)*1.9))));
    const unlinkedRows=Math.max(1,Math.ceil(Math.max(1,unlinkedSystems.length)/unlinkedColumns));
    unlinkedSystems.forEach((entry,index)=>{
      const saved=systemPositions[String(entry.system.id||"")];
      const column=index%unlinkedColumns;
      const row=Math.floor(index/unlinkedColumns);
      const defaultX=unlinkedColumns===1?50:7+(column/(unlinkedColumns-1))*86;
      const defaultY=unlinkedRows===1?50:10+(row/(unlinkedRows-1))*80;
      const xPct=Number.isFinite(Number(saved?.x))?Number(saved.x):defaultX;
      const yPct=Number.isFinite(Number(saved?.y))?Number(saved.y):defaultY;
      placedSystems.push({...entry,index,xPct,yPct,x:W*xPct/100,y:H*yPct/100});
    });

    return `<svg class="site-photo-map" viewBox="0 0 ${W} ${H}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="מפת אתר על גבי תמונת האתר עם ${buildings.length} מבנים ו-${placedSystems.length} מערכות אלקטרומכניות">
      <defs><linearGradient id="sitePhotoShade" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".04"/><stop offset="1" stop-color="#103b5b" stop-opacity=".14"/></linearGradient></defs>
      <rect width="${W}" height="${H}" rx="24" fill="#edf4f6"/>
      <image data-site-map-image data-image-key="${esc(siteMapImageKey())}" href="${esc(imageUrl)}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid meet"/>
      <rect x="4" y="4" width="${W-8}" height="${H-8}" rx="22" fill="url(#sitePhotoShade)" stroke="rgba(255,255,255,.78)" stroke-width="8"/>
      <g class="map-system-links">${placedSystems.filter(item=>item.placement).map(item=>`<line data-system-link="${esc(item.system.id)}" x1="${item.placement.x}" y1="${item.placement.y}" x2="${item.x}" y2="${item.y}"/>`).join("")}</g>
      <g class="camp-buildings">${placed.map(p=>{
        const id=esc(p.building.id);
        const name=buildingName(p.building)||"מבנה ללא שם";
        const number=buildingNumber(p.building);
        const label=esc(buildingLabel(p.building,p.index));
        const visibleNumber=esc(number||"—");
        const tooltipName=esc(name.length>28?name.slice(0,27)+"…":name);
        const tooltipNumber=esc(number?`מבנה ${number}`:"מספר מבנה לא הוגדר");
        const tooltipX=p.x<105?105-p.x:(p.x>W-105?W-105-p.x:0);
        const tooltipY=p.y<90?54:-54;
        const rooms=arr(cache.rooms).filter(r=>String(r.buildingId)===String(p.building.id)).length;
        const floors=arr(cache.floors).filter(f=>String(f.buildingId)===String(p.building.id)).length;
        const issues=arr(cache.issues).filter(i=>String(i.buildingId||i.structureId||"")===String(p.building.id)&&!isClosedIssue(i)).length;
        const paka=arr(cache.paka).filter(item=>String(item.buildingId||"")===String(p.building.id)&&isPakaActive(item.status)).length;
        const marker=issues>0?"issue":(paka>0?"work":"ok");
        const markerColor=marker==="issue"?"#ee5662":marker==="work"?"#f2a62f":"#31a58d";
        return `<g class="map-building real-building map-layout-item layout-building map-building-dot marker-${marker}" data-building-id="${id}" data-building-name="${esc(name)}" data-building-number="${esc(number)}" data-building-label="${label}" data-building-rooms="${rooms}" data-building-floors="${floors}" data-building-issues="${issues}" data-building-paka="${paka}" data-cluster-index="${p.index}" data-layout-x="${p.xPct}" data-layout-y="${p.yPct}" data-map-x="${p.x}" data-map-y="${p.y}" data-map-scale="1" data-ground-y="0" data-map-extent="30" data-map-min-y="30" transform="translate(${p.x} ${p.y})">
          <g class="map-building-visual" aria-hidden="true">
            <circle class="map-dot-halo" cx="0" cy="0" r="19" fill="#fff" fill-opacity=".94"/>
            <circle class="map-dot-core" cx="0" cy="0" r="14" fill="${markerColor}"/>
            <text class="map-dot-number" x="0" y="0" dy=".35em" text-anchor="middle">${visibleNumber}</text>
          </g>
          <g class="map-dot-tooltip" transform="translate(${tooltipX} ${tooltipY})" aria-hidden="true">
            <rect x="-96" y="-22" width="192" height="46" rx="11"/>
            <text class="map-dot-tooltip-name" x="0" y="-4" text-anchor="middle">${tooltipName}</text>
            <text class="map-dot-tooltip-number" x="0" y="14" text-anchor="middle">${tooltipNumber}</text>
          </g>
          <circle class="building-hitbox" cx="0" cy="0" r="30" fill="transparent"/>
        </g>`;
      }).join("")}</g>
      <g class="map-systems">${placedSystems.map(item=>{
        const system=item.system;
        const systemName=String(system.name||system.inventoryName||system.systemDescription||"מערכת אלקטרומכנית");
        const buildingLabel=item.building?(buildingName(item.building)||system.buildingName||"מבנה לא מוגדר"):"ללא שיוך למבנה";
        const linkedBuildingNumber=item.building?buildingNumber(item.building):"";
        const kind=topicKind(inventorySubject(system));
        return `<g class="map-system map-layout-item system-${kind}" data-system-id="${esc(system.id)}" data-linked-building-id="${esc(item.building?.id||"")}" data-system-label="${esc(systemName)}" data-system-subject="${esc(inventorySubject(system))}" data-linked-building-number="${esc(linkedBuildingNumber)}" data-map-x="${item.x}" data-map-y="${item.y}" data-map-scale="1" data-ground-y="0" data-map-extent="28" data-map-min-y="28" transform="translate(${item.x} ${item.y})">
          <title>${esc(systemName)} · ${esc(buildingLabel)}</title>
          <g class="map-system-visual" aria-hidden="true">
            <circle class="map-system-halo" cx="0" cy="0" r="21"/>
            <polygon class="map-system-core" points="0,-18 15,-9 15,9 0,18 -15,9 -15,-9"/>
            <path class="map-system-glyph" transform="translate(0 -5) scale(.72)" d="M0-7V7M-7 0H7M-5-5 5 5M5-5-5 5M0-3.2a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 1 0 0-6.4Z"/>
            ${linkedBuildingNumber?`<text class="map-system-building-number" x="0" y="11" text-anchor="middle">${esc(linkedBuildingNumber)}</text>`:""}
          </g>
          <circle class="system-hitbox" cx="0" cy="0" r="28" fill="transparent"/>
        </g>`;
      }).join("")}</g>
    </svg>`;
}

function campusSvg(m){
    const buildings=arr(m?.buildings);
    const imageUrl=siteMapImageUrl();
    if(imageUrl)return photoCampusSvg(m,imageUrl);
    const W=1080,H=500;
    const clusterSize=8;

    const complexBuckets=new Map(),unassigned=[];
    buildings.forEach((building,originalIndex)=>{
      const key=buildingComplexKey(building);
      const item={building,originalIndex,complexKey:key,complexLabel:buildingComplexLabel(building)};
      if(!key)unassigned.push(item);
      else{
        if(!complexBuckets.has(key))complexBuckets.set(key,[]);
        complexBuckets.get(key).push(item);
      }
    });

    const clusterGroups=[];
    complexBuckets.forEach((items,key)=>{
      for(let i=0;i<items.length;i+=clusterSize)
        clusterGroups.push({complexKey:key,complexLabel:items[0]?.complexLabel||"",items:items.slice(i,i+clusterSize)});
    });
    for(let i=0;i<unassigned.length;i+=clusterSize)
      clusterGroups.push({complexKey:"",complexLabel:"",items:unassigned.slice(i,i+clusterSize)});
    if(!clusterGroups.length)clusterGroups.push({complexKey:"",complexLabel:"",items:[]});
    const clusterCount=clusterGroups.length;

    /* Same baseline per depth row inside every cluster.
       No building in the same depth layer starts "lower" than its neighbours. */
    const localSlots=[
      {x:58, y:154,s:1.18}, // foreground centre — shared ground baseline
      {x:0,  y:154,s:1.04}, // foreground left
      {x:116,y:154,s:1.02}, // foreground right
      {x:24, y:111,s:.88},  // middle left — shared ground baseline
      {x:82, y:111,s:.85},  // middle centre/right
      {x:137,y:111,s:.82},  // middle far right
      {x:48, y:73,s:.73},   // rear left — shared ground baseline
      {x:108,y:73,s:.70}    // rear right
    ];

    /* First page is intentionally packed from the LEFT.
       38 buildings = 5 clusters and all five fit in this viewport.
       Up to 8 clusters still fit before we extend the virtual city. */
    const pageAnchors=[
      {x:24, y:6,   d:.92},
      {x:224,y:2,   d:.98},
      {x:430,y:8,   d:1.04},
      {x:92, y:218, d:1.10},
      {x:322,y:210, d:1.16},
      {x:554,y:198, d:1.20},
      {x:690,y:12,  d:1.00},
      {x:800,y:218, d:1.18}
    ];

    const clustersPerPage=pageAnchors.length;
    const pageWidth=1040;
    const anchors=[];
    for(let i=0;i<clusterCount;i++){
      const page=Math.floor(i/clustersPerPage);
      const base=pageAnchors[i%clustersPerPage];
      anchors.push({x:base.x+page*pageWidth,y:base.y,d:base.d});
    }
    const pages=Math.max(1,Math.ceil(clusterCount/clustersPerPage));
    const virtualW=pages===1 ? W : W+(pages-1)*pageWidth;

    const placed=[];
    clusterGroups.forEach((group,ci)=>{
      const anchor=anchors[ci] || anchors[anchors.length-1] || {x:28,y:42,d:1};
      group.items.forEach((item,li)=>{
        const p=localSlots[li] || localSlots[li%localSlots.length];
        placed.push({
          building:item.building,index:item.originalIndex,clusterIndex:ci,
          complexKey:group.complexKey,complexLabel:group.complexLabel,
          x:anchor.x+p.x*anchor.d,y:anchor.y+p.y*anchor.d,scale:p.s*anchor.d
        });
      });
    });
    placed.sort((a,b)=>(a.y-b.y)||(a.x-b.x));

    let roads="";
    for(let page=0;page<pages;page++){
      const ox=page*pageWidth;
      roads+=`
        <!-- Strong perspective lying-Y: narrow at the distant left branches,
             wider as the two branches converge toward the near right stem. -->
        <path d="M${ox+1038} 260
                 C${ox+930} 258 ${ox+850} 252 ${ox+760} 230
                 C${ox+650} 202 ${ox+570} 162 ${ox+490} 126
                 C${ox+365} 70 ${ox+220} 58 ${ox+28} 100"
              class="camp-road y-upper"/>
        <path d="M${ox+1038} 260
                 C${ox+930} 258 ${ox+850} 252 ${ox+760} 230
                 C${ox+650} 202 ${ox+570} 162 ${ox+490} 126
                 C${ox+365} 70 ${ox+220} 58 ${ox+28} 100"
              class="camp-road-line"/>
        <path d="M${ox+760} 230
                 C${ox+650} 268 ${ox+585} 320 ${ox+485} 365
                 C${ox+365} 420 ${ox+205} 425 ${ox+25} 374"
              class="camp-road y-lower"/>
        <path d="M${ox+760} 230
                 C${ox+650} 268 ${ox+585} 320 ${ox+485} 365
                 C${ox+365} 420 ${ox+205} 425 ${ox+25} 374"
              class="camp-road-line"/>
        <path d="M${ox+870} 250 C${ox+900} 182 ${ox+942} 120 ${ox+1000} 76"
              class="camp-road minor"/>
        <path d="M${ox+870} 250 C${ox+900} 182 ${ox+942} 120 ${ox+1000} 76"
              class="camp-road-line minor"/>
      `;
    }

    const treeSpots=[
      [18,40,.52],[190,28,.50],[390,35,.52],[610,35,.54],[830,52,.54],[1015,110,.55],
      [35,218,.56],[255,215,.50],[505,218,.52],[735,205,.54],[970,330,.58],
      [35,455,.58],[245,462,.52],[515,448,.56],[760,442,.54],[930,445,.58]
    ];
    let trees="";
    for(let page=0;page<pages;page++){
      const ox=page*pageWidth;
      trees+=treeSpots.map(t=>cypressSvg(ox+t[0],t[1],t[2])).join("");
    }

    return `<svg viewBox="0 0 ${virtualW} ${H}" width="${virtualW}" height="${H}" role="img" aria-label="מפת אתר סכמטית עם ${buildings.length} מבנים">
      <defs>
        <linearGradient id="campGround" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fcfefe"/><stop offset="1" stop-color="#edf6f8"/></linearGradient>
        <pattern id="campGrid" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M28 0H0V28" fill="none" stroke="#dce9ee" stroke-width=".65"/></pattern>
      </defs>
      <rect x="8" y="8" width="${virtualW-16}" height="484" rx="24" fill="url(#campGround)" stroke="#dce8ee"/>
      <rect x="8" y="8" width="${virtualW-16}" height="484" rx="24" fill="url(#campGrid)" opacity=".45"/>
      ${roads}
      ${trees}
      <g class="camp-buildings">${placed.map(p=>{
        const complexAttr=p.complexLabel?` data-complex-label="${esc(p.complexLabel)}"`:"";
        return isoBuildingSvg(p.building,p.index,p.x,p.y,p.scale)
          .replace('class="map-building real-building"',
                   'class="map-building real-building" data-cluster-index="'+p.clusterIndex+'"'+complexAttr);
      }).join("")}</g>
    </svg>`;
}
function bindCampusMap(){
    const stage=document.querySelector(".camp-map-stage");
    const preview=document.getElementById("campBuildingPreview");
    const editButton=document.getElementById("mapLayoutEdit");
    const saveButton=document.getElementById("mapLayoutSave");
    const cancelButton=document.getElementById("mapLayoutCancel");
    const layoutStatus=document.getElementById("mapLayoutStatus");
    const layerInputs=[...document.querySelectorAll('input[name="siteMapLayer"]')];
    const zoomOut=document.getElementById("mapZoomOut");
    const zoomIn=document.getElementById("mapZoomIn");
    const zoomReset=document.getElementById("mapZoomReset");
    const zoomRange=document.getElementById("mapZoomRange");
    const zoomValue=document.getElementById("mapZoomValue");
    if(!stage||!preview)return;

    let activeEl=null;
    let activeCluster=null;
    let clusterCursor=0;
    let dragging=false,startX=0,startY=0,startScroll=0,startScrollTop=0,moved=false;
    let editMode=false,layoutDrag=null,editSnapshot=null,hoverHideTimer=0;

    const buildings=[...stage.querySelectorAll(".real-building[data-building-id]")];
    const systems=[...stage.querySelectorAll(".map-system[data-system-id]")];
    const layoutItems=[...buildings,...systems];
    const svg=stage.querySelector("svg");
    const editable=Boolean(svg?.classList.contains("site-photo-map"));
    const normalizedZoom=Math.max(1,Math.min(3,Number(state.mapZoom)||1));
    if(editable){
      state.mapZoom=normalizedZoom;
      stage.style.setProperty("--map-zoom-width",`${Math.round(normalizedZoom*100)}%`);
      stage.classList.toggle("is-map-zoomed",normalizedZoom>1.001);
    }
    const siteImage=stage.querySelector("[data-site-map-image]");
    if(siteImage){
      const imageKey=String(siteImage.dataset.imageKey||"");
      siteImage.addEventListener("error",()=>{
        if(!imageKey||state.siteImageFailedKey===imageKey)return;
        state.siteImageFailedKey=imageKey;
        requestAnimationFrame(()=>safeRenderSiteDashboard("site image fallback"));
      },{once:true});
    }

    const mapPoint=e=>{
      const rect=svg.getBoundingClientRect();
      const box=svg.viewBox.baseVal;
      return {
        x:box.x+(e.clientX-rect.left)/rect.width*box.width,
        y:box.y+(e.clientY-rect.top)/rect.height*box.height
      };
    };
    const capturePositionMap=(elements,idKey)=>{
      const box=svg.viewBox.baseVal;
      const result={};
      elements.forEach(el=>{
        const id=String(el.dataset[idKey]||"");
        if(!/^[a-f0-9]{24}$/i.test(id))return;
        result[id]={
          x:Math.round((Number(el.dataset.mapX||0)-box.x)/box.width*10000)/100,
          y:Math.round((Number(el.dataset.mapY||0)-box.y)/box.height*10000)/100
        };
      });
      return result;
    };
    const captureLayout=()=>({
      positions:capturePositionMap(buildings,"buildingId"),
      systemPositions:capturePositionMap(systems,"systemId")
    });
    const updateSystemLinks=()=>{
      const buildingById=new Map(buildings.map(el=>[String(el.dataset.buildingId||""),el]));
      systems.forEach(el=>{
        const link=stage.querySelector(`[data-system-link="${el.dataset.systemId||""}"]`);
        const building=buildingById.get(String(el.dataset.linkedBuildingId||""));
        if(!link||!building)return;
        link.setAttribute("x1",building.dataset.mapX||"0");
        link.setAttribute("y1",building.dataset.mapY||"0");
        link.setAttribute("x2",el.dataset.mapX||"0");
        link.setAttribute("y2",el.dataset.mapY||"0");
      });
    };
    const updateLayoutItemPosition=(el,x,y)=>{
      const scale=Number(el.dataset.mapScale||.78);
      const groundY=Number(el.dataset.groundY||90);
      el.dataset.mapX=String(x);
      el.dataset.mapY=String(y);
      el.setAttribute("transform",`translate(${x} ${y-groundY*scale}) scale(${scale})`);
      updateSystemLinks();
    };
    const positionBounds=el=>{
      const box=svg.viewBox.baseVal;
      const scale=Number(el.dataset.mapScale||.78);
      const extent=Number(el.dataset.mapExtent||105*scale);
      const minY=Number(el.dataset.mapMinY||95*scale);
      return {box,scale,extent,minY};
    };
    const setEditorUi=enabled=>{
      editMode=enabled;
      stage.classList.toggle("layout-editing",enabled);
      layoutItems.forEach(el=>{
        if(enabled){
          el.setAttribute("tabindex","0");
          el.setAttribute("role","button");
          const label=el.dataset.systemLabel||el.dataset.buildingLabel||"פריט מפה";
          el.setAttribute("aria-label",`${label} · גרירה או חיצים להזזת המיקום`);
        }else{
          el.removeAttribute("tabindex");
          el.removeAttribute("role");
          el.removeAttribute("aria-label");
        }
      });
      if(editButton)editButton.hidden=enabled;
      if(saveButton)saveButton.hidden=!enabled;
      if(cancelButton)cancelButton.hidden=!enabled;
      if(layoutStatus)layoutStatus.textContent=enabled?"גרור מבנה או מערכת, או השתמש בחיצים למיקום מדויק":"";
    };

    const geometry=()=>buildings.map(el=>{
      const hit=el.querySelector(".building-hitbox");
      if(!hit)return null;
      const r=hit.getBoundingClientRect();
      if(!r.width||!r.height)return null;
      return {
        el,hit,
        cluster:Number(el.dataset.clusterIndex||0),
        left:r.left,top:r.top,right:r.right,bottom:r.bottom,
        cx:(r.left+r.right)/2,cy:(r.top+r.bottom)/2
      };
    }).filter(Boolean);

    let hitboxes=geometry();
    let geometryScrollX=window.scrollX;
    let geometryScrollY=window.scrollY;
    let geometryStageScroll=stage.scrollLeft;
    let geometryStageScrollTop=stage.scrollTop;
    const refreshRects=()=>{
      hitboxes=geometry();
      geometryScrollX=window.scrollX;
      geometryScrollY=window.scrollY;
      geometryStageScroll=stage.scrollLeft;
      geometryStageScrollTop=stage.scrollTop;
    };
    const ensureFreshRects=()=>{
      if(geometryScrollX!==window.scrollX||geometryScrollY!==window.scrollY||geometryStageScroll!==stage.scrollLeft||geometryStageScrollTop!==stage.scrollTop){
        refreshRects();
      }
    };

    const clusterMembers=cluster=>{
      return hitboxes.filter(h=>h.cluster===cluster)
        .sort((a,b)=>(b.bottom-a.bottom)||(a.left-b.left));
    };

    const hidePreview=()=>{
      window.clearTimeout(hoverHideTimer);
      hoverHideTimer=0;
      if(activeEl)activeEl.classList.remove("map-hover-active");
      activeEl=null;activeCluster=null;clusterCursor=0;
      window.__siteMapHoverActive=false;
      preview.classList.remove("show");
      preview.classList.remove("system-preview");
      preview.innerHTML="";
      if(window.__siteMapPendingRender){
        window.__siteMapPendingRender=false;
        requestAnimationFrame(()=>safeRenderSiteDashboard("hover released"));
      }
    };

    const cancelPreviewHide=()=>{
      window.clearTimeout(hoverHideTimer);
      hoverHideTimer=0;
    };

    const schedulePreviewHide=()=>{
      cancelPreviewHide();
      hoverHideTimer=window.setTimeout(()=>{
        if(!preview.matches(":hover"))hidePreview();
      },140);
    };

    const showBuilding=(el)=>{
      if(!el)return;
      cancelPreviewHide();
      if(activeEl)activeEl.classList.remove("map-hover-active");
      activeEl=el;
      /* SVG paints siblings in document order. Move the active marker to the
         end so its name tooltip stays above every nearby marker. */
      activeEl.parentNode?.append(activeEl);
      activeEl.classList.add("map-hover-active");
      activeCluster=Number(el.dataset.clusterIndex||0);
      const members=clusterMembers(activeCluster);
      clusterCursor=Math.max(0,members.findIndex(h=>h.el===el));
      window.__siteMapHoverActive=true;

      const id=el.dataset.buildingId||"";
      const floors=Number(el.dataset.buildingFloors||0);
      const rooms=Number(el.dataset.buildingRooms||0);
      const issues=Number(el.dataset.buildingIssues||0);
      const paka=Number(el.dataset.buildingPaka||0);
      const building=arr((getCache()||{}).buildings).find(b=>String(b.id)===String(id));
      if(!building){hidePreview();return;}

      /* Use the exact SAME deterministic SVG assignment as the map,
         but render it at a clean local origin so no map transform can clip it. */
      const assignedIndex=buildings.findIndex(b=>String(b.id)===String(id));
      const previewType=buildingArchetype(building,Math.max(0,assignedIndex));
      const previewScale=.78;
      const previewGroundY=buildingGroundY(previewType)*previewScale+8;
      const previewMarkup=isoBuildingSvg(
          building,
          Math.max(0,assignedIndex),
          18,
          previewGroundY,
          previewScale
        )
        .replace(/<rect class="building-hitbox"[^>]*><\/rect>/g,"")
        .replace(/<rect class="building-hitbox"[^>]*\/>/g,"");

      const visual=document.createElement("div");
      visual.className="building-preview-visual";
      const buildingFallback=`<svg viewBox="0 0 125 135" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${previewMarkup}</svg>`;
      const buildingAsset=mapBuildingAssetUrl(building);
      visual.innerHTML=buildingAsset
        ? `<img class="map-preview-asset" src="${esc(buildingAsset)}" alt="" loading="eager" decoding="async">`
        : buildingFallback;
      visual.querySelector("img")?.addEventListener("error",()=>{visual.innerHTML=buildingFallback},{once:true});

      const copy=document.createElement("div");
      copy.className="building-preview-copy";
      const actualComplexLabel=el.dataset.complexLabel||buildingComplexLabel(building);
      const previewName=buildingName(building)||"מבנה ללא שם";
      const previewNumber=buildingNumber(building);
      copy.innerHTML=`<strong>${esc(previewName)}</strong>
        <b class="preview-building-number">${esc(previewNumber?`מבנה ${previewNumber}`:"מספר מבנה לא הוגדר")}</b>
        ${actualComplexLabel?`<b class="preview-complex">מתחם ${esc(actualComplexLabel)}</b>`:""}
        <span>${floors?floors+" קומות":""}${floors&&rooms?" · ":""}${rooms?rooms+" חדרים":""}</span>
        <small>${issues?issues+" תקלות פתוחות":""}${issues&&paka?" · ":""}${paka?paka+" פק״עות פעילות":""}</small>
        <em>לחיצה על המבנה לפתיחת הכרטיס</em>`;

      const nav=document.createElement("div");
      nav.className="cluster-cycle";
      const navComplexLabel=el.dataset.complexLabel||"";
      nav.innerHTML=`<button type="button" data-cluster-prev aria-label="מבנה קודם">‹</button>
        <span>${navComplexLabel?`מתחם ${esc(navComplexLabel)} · `:""}${clusterCursor+1} מתוך ${members.length}</span>
        <button type="button" data-cluster-next aria-label="מבנה הבא">›</button>`;

      preview.innerHTML="";
      preview.classList.remove("system-preview");
      preview.append(visual,copy,nav);
      preview.classList.add("show");

      nav.querySelector("[data-cluster-prev]").onclick=e=>{
        e.stopPropagation();
        const list=clusterMembers(activeCluster);
        clusterCursor=(clusterCursor-1+list.length)%list.length;
        showBuilding(list[clusterCursor].el);
      };
      nav.querySelector("[data-cluster-next]").onclick=e=>{
        e.stopPropagation();
        const list=clusterMembers(activeCluster);
        clusterCursor=(clusterCursor+1)%list.length;
        showBuilding(list[clusterCursor].el);
      };
    };

    const showSystem=(el)=>{
      if(!el)return;
      cancelPreviewHide();
      if(activeEl)activeEl.classList.remove("map-hover-active");
      activeEl=el;
      activeEl.parentNode?.append(activeEl);
      activeEl.classList.add("map-hover-active");
      activeCluster=null;
      clusterCursor=0;
      window.__siteMapHoverActive=true;

      const system=arr((getCache()||{}).inventory).find(item=>String(item.id||"")===String(el.dataset.systemId||""));
      if(!system){hidePreview();return;}
      const linkedBuilding=linkedBuildingForSystem(system,arr((getCache()||{}).buildings));
      const subject=inventorySubject(system);
      const systemName=system.name||system.inventoryName||system.systemDescription||"מערכת אלקטרומכאנית";
      const status=system.readiness||system.status||system.condition||system.inspectionStatus||"לא הוגדר";
      const systemAsset=mapSystemAssetUrl(system);
      const systemFallback=`<span class="system-preview-fallback topic-${topicKind(subject)}">${topicIconSvg(subject)}<small>${esc(subject)}</small></span>`;

      const visual=document.createElement("div");
      visual.className="building-preview-visual system-preview-visual";
      visual.innerHTML=systemAsset
        ? `<img class="map-preview-asset" src="${esc(systemAsset)}" alt="" loading="eager" decoding="async">`
        : systemFallback;
      visual.querySelector("img")?.addEventListener("error",()=>{visual.innerHTML=systemFallback},{once:true});

      const copy=document.createElement("div");
      copy.className="building-preview-copy system-preview-copy";
      const linkedName=linkedBuilding?buildingName(linkedBuilding)||system.buildingName:"";
      const linkedNumber=linkedBuilding?buildingNumber(linkedBuilding):"";
      const systemType=system.inventoryType||system.type||inventoryManagement(system)||"מערכת אלקטרומכאנית";
      const location=system.location||system.roomName||system.floorName||"";
      copy.innerHTML=`<strong>${esc(systemName)}</strong>
        <b class="preview-system-subject">${esc(subject)} · ${esc(systemType)}</b>
        <span>מצב / כשירות: ${esc(status)}</span>
        ${location?`<small>מיקום: ${esc(location)}</small>`:""}
        ${linkedName||linkedNumber?`<b class="preview-linked-building">משויך ל${linkedNumber?`מבנה ${esc(linkedNumber)}`:"מבנה"}${linkedName?` · ${esc(linkedName)}`:""}</b>`:""}
        <em>לחיצה על המערכת לפתיחת הפרטים</em>`;

      preview.innerHTML="";
      preview.classList.add("system-preview");
      preview.append(visual,copy);
      preview.classList.add("show");
    };

    const resolveAt=(x,y)=>{
      const matches=hitboxes.filter(h=>x>=h.left&&x<=h.right&&y>=h.top&&y<=h.bottom);
      if(!matches.length)return null;

      /* Prefer the visually closest/frontmost building, but cluster navigation
         makes every covered member explicitly reachable. */
      matches.sort((a,b)=>{
        const da=(a.cx-x)**2+(a.cy-y)**2;
        const db=(b.cx-x)**2+(b.cy-y)**2;
        return da-db || b.bottom-a.bottom;
      });
      return matches[0].el;
    };

    const applyLayerMode=value=>{
      const layer=["all","buildings","systems"].includes(value)?value:"all";
      state.mapLayer=layer;
      stage.classList.toggle("map-layer-buildings",layer==="buildings");
      stage.classList.toggle("map-layer-systems",layer==="systems");
      layerInputs.forEach(input=>{input.checked=input.value===layer});
      hidePreview();
      requestAnimationFrame(refreshRects);
    };

    const updateZoomUi=zoom=>{
      const percent=Math.round(zoom*100);
      if(zoomRange)zoomRange.value=String(percent);
      if(zoomValue)zoomValue.textContent=`${percent}%`;
      if(zoomOut)zoomOut.disabled=zoom<=1.001;
      if(zoomIn)zoomIn.disabled=zoom>=2.999;
      if(zoomReset)zoomReset.disabled=zoom<=1.001;
    };
    const setMapZoom=(value,preserveCenter=true)=>{
      if(!editable)return;
      const zoom=Math.max(1,Math.min(3,Number(value)||1));
      const centerX=stage.scrollWidth?((stage.scrollLeft+stage.clientWidth/2)/stage.scrollWidth):.5;
      const centerY=stage.scrollHeight?((stage.scrollTop+stage.clientHeight/2)/stage.scrollHeight):.5;
      state.mapZoom=zoom;
      stage.style.setProperty("--map-zoom-width",`${Math.round(zoom*100)}%`);
      stage.style.setProperty("--map-building-rest-scale",String(.72/zoom));
      stage.style.setProperty("--map-building-hover-scale",String(.98/zoom));
      stage.style.setProperty("--map-system-rest-scale",String(.64/zoom));
      stage.style.setProperty("--map-system-hover-scale",String(.96/zoom));
      stage.style.setProperty("--map-marker-hit-scale",String(1/zoom));
      stage.classList.toggle("is-map-zoomed",zoom>1.001);
      updateZoomUi(zoom);
      hidePreview();
      requestAnimationFrame(()=>{
        if(zoom<=1.001){
          stage.scrollLeft=0;
          stage.scrollTop=0;
        }else if(preserveCenter){
          stage.scrollLeft=Math.max(0,centerX*stage.scrollWidth-stage.clientWidth/2);
          stage.scrollTop=Math.max(0,centerY*stage.scrollHeight-stage.clientHeight/2);
        }
        refreshRects();
      });
    };

    layerInputs.forEach(input=>input.addEventListener("change",()=>{
      if(input.checked)applyLayerMode(input.value);
    }));
    zoomRange?.addEventListener("input",()=>setMapZoom(Number(zoomRange.value)/100,true));
    zoomOut?.addEventListener("click",()=>setMapZoom((Number(state.mapZoom)||1)-.25,true));
    zoomIn?.addEventListener("click",()=>setMapZoom((Number(state.mapZoom)||1)+.25,true));
    zoomReset?.addEventListener("click",()=>setMapZoom(1,false));
    applyLayerMode(state.mapLayer);
    setMapZoom(state.mapZoom,false);

    if(editButton){
      editButton.disabled=!editable||state.siteLayout?.status==="loading";
      editButton.onclick=()=>{
        if(!editable)return;
        hidePreview();
        editSnapshot={
          positions:JSON.parse(JSON.stringify(state.siteLayout?.positions||{})),
          systemPositions:JSON.parse(JSON.stringify(state.siteLayout?.systemPositions||{}))
        };
        Object.assign(state.siteLayout,captureLayout());
        setEditorUi(true);
      };
    }
    if(cancelButton){
      cancelButton.onclick=()=>{
        state.siteLayout.positions=editSnapshot?.positions||{};
        state.siteLayout.systemPositions=editSnapshot?.systemPositions||{};
        setEditorUi(false);
        renderSiteDashboard();
      };
    }
    if(saveButton){
      saveButton.onclick=async()=>{
        saveButton.disabled=true;
        if(layoutStatus)layoutStatus.textContent="שומר מיקומים…";
        try{
          const layout=captureLayout();
          await saveSiteLayout(layout.positions,layout.systemPositions);
          setEditorUi(false);
          if(layoutStatus)layoutStatus.textContent="המיקומים נשמרו";
        }catch(error){
          console.error("[SITE MAP] layout save failed",error);
          if(layoutStatus)layoutStatus.textContent="השמירה נכשלה · נסה שוב";
        }finally{
          saveButton.disabled=false;
        }
      };
    }

    layoutItems.forEach(el=>el.addEventListener("keydown",e=>{
      if(!editMode||!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
      e.preventDefault();
      const {box,extent,minY}=positionBounds(el);
      const step=e.shiftKey?24:8;
      const dx=e.key==="ArrowLeft"?-step:e.key==="ArrowRight"?step:0;
      const dy=e.key==="ArrowUp"?-step:e.key==="ArrowDown"?step:0;
      const x=Math.max(box.x+extent,Math.min(box.x+box.width-extent,Number(el.dataset.mapX||0)+dx));
      const y=Math.max(box.y+minY,Math.min(box.y+box.height-minY,Number(el.dataset.mapY||0)+dy));
      updateLayoutItemPosition(el,x,y);
      Object.assign(state.siteLayout,captureLayout());
      if(layoutStatus)layoutStatus.textContent="שינויים טרם נשמרו";
      refreshRects();
    }));

    stage.addEventListener("pointermove",e=>{
      if(editMode || layoutDrag || dragging || e.target.closest?.(".camp-building-preview"))return;
      const systemEl=e.target.closest?.(".map-system[data-system-id]");
      if(systemEl){
        if(systemEl!==activeEl)showSystem(systemEl);
        else cancelPreviewHide();
        return;
      }
      ensureFreshRects();
      const activeHit=activeEl?hitboxes.find(h=>h.el===activeEl):null;
      if(activeHit && e.clientX>=activeHit.left-6&&e.clientX<=activeHit.right+6&&e.clientY>=activeHit.top-6&&e.clientY<=activeHit.bottom+6){
        cancelPreviewHide();
        return;
      }
      const resolved=resolveAt(e.clientX,e.clientY);
      if(resolved){
        if(resolved!==activeEl)showBuilding(resolved);
        else cancelPreviewHide();
      }else if(activeEl){
        schedulePreviewHide();
      }
    });

    stage.addEventListener("pointerleave",schedulePreviewHide);

    stage.addEventListener("click",e=>{
      if(editMode||e.target.closest?.(".camp-building-preview")||moved)return;
      const systemEl=e.target.closest?.(".map-system[data-system-id]");
      if(systemEl){
        const item=arr((getCache()||{}).inventory).find(row=>String(row.id||"")===String(systemEl.dataset.systemId||""));
        if(item)openInventoryDrawer(item);
        return;
      }
      ensureFreshRects();
      const resolved=resolveAt(e.clientX,e.clientY)||(activeEl?.dataset?.buildingId?activeEl:null);
      if(!resolved)return;
      openStructure(resolved.dataset.buildingId||"");
    });

    /* Preview remains interactive, so the cluster arrows can be used. */
    preview.addEventListener("pointerenter",()=>{cancelPreviewHide();window.__siteMapHoverActive=true});
    preview.addEventListener("pointerleave",schedulePreviewHide);

    stage.scrollLeft=0;
    stage.scrollTop=0;
    stage.addEventListener("pointerdown",e=>{
      if(e.target.closest?.(".camp-building-preview"))return;
      ensureFreshRects();
      moved=false;
      if(editMode){
        const el=e.target.closest?.(".map-layout-item")||resolveAt(e.clientX,e.clientY);
        if(!el)return;
        const point=mapPoint(e);
        layoutDrag={
          el,
          pointerId:e.pointerId,
          startPoint:point,
          startX:Number(el.dataset.mapX||0),
          startY:Number(el.dataset.mapY||0)
        };
        stage.setPointerCapture?.(e.pointerId);
        stage.classList.add("moving-building");
        e.preventDefault();
        return;
      }
      if(e.target.closest?.(".map-system"))return;
      if(resolveAt(e.clientX,e.clientY))return;
      dragging=true;startX=e.clientX;startY=e.clientY;startScroll=stage.scrollLeft;startScrollTop=stage.scrollTop;
      stage.setPointerCapture?.(e.pointerId);stage.classList.add("dragging");
    });
    stage.addEventListener("pointermove",e=>{
      if(layoutDrag){
        const point=mapPoint(e);
        const {box,extent,minY}=positionBounds(layoutDrag.el);
        const dx=point.x-layoutDrag.startPoint.x;
        const dy=point.y-layoutDrag.startPoint.y;
        const x=Math.max(box.x+extent,Math.min(box.x+box.width-extent,layoutDrag.startX+dx));
        const y=Math.max(box.y+minY,Math.min(box.y+box.height-minY,layoutDrag.startY+dy));
        if(Math.abs(dx)>1||Math.abs(dy)>1)moved=true;
        updateLayoutItemPosition(layoutDrag.el,x,y);
        Object.assign(state.siteLayout,captureLayout());
        if(layoutStatus)layoutStatus.textContent="שינויים טרם נשמרו";
        refreshRects();
        return;
      }
      if(!dragging)return;
      const dx=e.clientX-startX;
      const dy=e.clientY-startY;
      if(Math.abs(dx)>4||Math.abs(dy)>4)moved=true;
      stage.scrollLeft=startScroll-dx;
      stage.scrollTop=startScrollTop-dy;
      refreshRects();
    });
    const stop=e=>{
      if(layoutDrag){
        layoutDrag=null;
        stage.classList.remove("moving-building");
      }
      dragging=false;stage.classList.remove("dragging");refreshRects();
      try{stage.releasePointerCapture?.(e.pointerId)}catch(_){}
    };
    stage.addEventListener("pointerup",stop);
    stage.addEventListener("pointercancel",stop);
    window.addEventListener("resize",refreshRects,{passive:true});
}
function executionPipeline(m){
    const done=m.paka.filter(x=>isPakaDone(x.status)).length;
    return `<section class="command-panel pipeline-panel">
      <div class="command-head"><div><div class="command-title">פרויקטים ופקודות עבודה</div><div class="command-sub">מהתקציב המאושר ועד מימוש בפועל</div></div><button class="command-link" data-go="budget">הצג פירוט מלא ←</button></div>
      <div class="execution-pipeline">
        <div class="pipe-step" data-go="projects"><div class="pipe-icon" style="--pc:#8b6dc4">▣</div><strong>${m.projects.length}</strong><span>פרויקטים</span></div>
        <div class="pipe-arrow"><i></i></div>
        <div class="pipe-step" data-go="budget"><div class="pipe-icon" style="--pc:var(--brand-purple)">₪</div><strong>${esc(moneyShort(m.bt.approved))}</strong><span>תקציב מאושר</span></div>
        <div class="pipe-arrow"><i></i></div>
        <div class="pipe-step" data-go="budget"><div class="pipe-icon" style="--pc:var(--brand-green)">▤</div><strong>${esc(moneyShort(m.bt.drawn))}</strong><span>הוצאות</span></div>
        <div class="pipe-arrow"><i></i></div>
        <div class="pipe-step" data-go="paka"><div class="pipe-icon" style="--pc:var(--brand-orange)">⚒</div><strong>${m.paka.length}</strong><span>פקודות עבודה</span></div>
        <div class="pipe-arrow"><i></i></div>
        <div class="pipe-step" data-go="schedule"><div class="pipe-icon" style="--pc:#3888d8">⚑</div><strong>${m.milestones.length}</strong><span>אבני דרך</span></div>
        <div class="pipe-arrow"><i></i></div>
        <div class="pipe-step" data-go="paka"><div class="pipe-icon" style="--pc:var(--brand-teal)">✓</div><strong>${m.execution===null?"—":m.execution+"%"}</strong><span>ביצוע · ${done}/${m.paka.length||0} נסגרו</span></div>
      </div>
    </section>`;
}
function attentionPanel(m){
    const now=Date.now();
    const overduePaka=m.paka.filter(x=>{
      const e=itemDate(x,["plannedEndTs","plannedEndDate"]);
      return normalize(x.status)==="באיחור" || (e && e<now && isPakaActive(x.status));
    }).length;
    const overdueProjects=m.projects.filter(x=>{
      const e=itemDate(x,["estimatedEndTs","estimatedEndDate","endTs","endDate"]);
      return normalize(x.status)==="באיחור" || (e && e<now && !isProjectInactive(x.status));
    }).length;
    const nearMilestones=m.milestones.filter(x=>{
      const d=itemDate(x,["targetTs","targetDate"]);return d && d>=now && d<=now+14*86400000;
    }).length;
    return `<section class="command-panel attention-panel">
      <div class="command-head"><div><div class="command-title">מה דורש תשומת לב?</div></div></div>
      <div class="attention-list">
        <button class="attention-item danger" data-go="projects"><div class="attention-icon">!</div><div><strong>פרויקטים שעברו יעד</strong><small>תאריך הסיום חלף והפרויקט לא סגור</small></div><div class="attention-value">${overdueProjects}</div></button>
        <button class="attention-item danger" data-go="paka"><div class="attention-icon">!</div><div><strong>פק״עות שעברו יעד</strong><small>תאריך היעד חלף והפקודה עדיין פתוחה</small></div><div class="attention-value">${overduePaka}</div></button>
        <button class="attention-item warn" data-go="schedule"><div class="attention-icon">◆</div><div><strong>אבני דרך ב־14 הימים הקרובים</strong><small>נקודות ביצוע שדורשות מעקב</small></div><div class="attention-value">${nearMilestones}</div></button>
        <button class="attention-item warn" data-go="treatments"><div class="attention-icon">⌁</div><div><strong>טיפולים באיחור</strong><small>יעד הטיפול חלף והוא לא הושלם</small></div><div class="attention-value">${m.treatmentOverdue}</div></button>
        <button class="attention-item info" data-go="budget"><div class="attention-icon">₪</div><div><strong>יתרת תקציב</strong><small>תקציב מאושר פחות הוצאות שנקלטו</small></div><div class="attention-value">${esc(moneyShort(m.bt.remaining))}</div></button>
      </div>
    </section>`;
}
function issueDonutPanel(m){
    const total=m.openIssues.length;
    const counts=new Map();
    m.openIssues.forEach(issue=>{
      const status=String(deepValueByKey(issue,"סטטוס")??issue.status??"ללא סטטוס").trim()||"ללא סטטוס";
      counts.set(status,(counts.get(status)||0)+1);
    });
    const colors=["#ee5662","#3888d8","#f2a62f","#83cce2"];
    const sorted=[...counts.entries()].sort((a,b)=>b[1]-a[1]);
    const groups=sorted.slice(0,3).map((x,i)=>[x[0],x[1],colors[i]]);
    const other=sorted.slice(3).reduce((sum,x)=>sum+x[1],0);
    if(other)groups.push(["סטטוסים נוספים",other,colors[3]]);
    while(groups.length<4)groups.push(["",0,colors[groups.length]]);
    let acc=0;const cuts=groups.slice(0,3).map(g=>{acc+=total?g[1]/total*100:0;return Math.round(acc)});
    return `<section class="command-panel issues-picture">
      <div class="command-head"><div><div class="command-title">תמונת תקלות</div><div class="command-sub">מבט מהיר על עומס התקלות הפתוחות</div></div><button class="command-link" data-go="issues">הצג הכל ←</button></div>
      <div class="issue-donut-layout">
        <div class="issue-donut" style="--a:${cuts[0]||0};--b:${cuts[1]||0};--c:${cuts[2]||0}">
          <div class="issue-donut-center"><div><strong>${total}</strong><br><small>פתוחות</small></div></div>
        </div>
        <div class="issue-legend">${groups.filter(g=>g[0]).map(g=>`<div class="issue-legend-row"><i style="background:${g[2]}"></i><span>${esc(g[0])}</span><strong>${g[1]}</strong></div>`).join("")||`<div class="issue-legend-row"><span>אין תקלות פתוחות</span><strong>0</strong></div>`}</div>
      </div>
    </section>`;
}
function sourceProgressLabel(source,count){
    const status=sourceStatus(source);
    const p=(state.sourceProgress&&state.sourceProgress[source])||null;
    if(status==="error") return `<span class="qm-status error">שגיאה בטעינה</span>`;
    if(status==="loading"){
      const loaded=p?.loaded??count??0;
      const total=p?.total;
      return `<span class="qm-status loading"><i></i>${total!==null&&total!==undefined?`נטענו ${loaded} מתוך ${total}`:`נטענו ${loaded} · ממשיך לטעון`}</span>`;
    }
    if(status==="loaded") return `<span class="qm-status loaded"><i>✓</i>${count} פריטים</span>`;
    return `<span class="qm-status waiting"><i></i>ממתין לטעינה</span>`;
}
function quickModules(m){
    const cache=getCache()||{};
    const counts={
      buildings:m.buildings.length,rooms:m.rooms.length,inventory:m.inventory.length,
      issues:m.openIssues.length,treatments:m.treatments.length,reviews:m.reviews.length,
      maintenance:arr(state.site?.contracts).length||arr(cache.contracts).length,
      projects:m.projects.length,paka:m.paka.length,
      budget:arr(cache.budgetDetails).length+arr(cache.withdrawals).length,
      schedule:timelineData({includeIssues:false}).length
    };
    const q=SITE_NAV_ITEMS.filter(item=>item.id!=="site").map(item=>({...item,count:counts[item.id]||0}));
    return `<div class="quick-modules">${q.map(x=>`<div class="quick-module qm-${sourceStatus(x.source)}" data-go="${x.id}">
      <div><b>${x.label}</b>${x.id==="schedule"?`<span class="qm-status loaded"><i>↗</i>גאנט ותכנית פעילות</span>`:sourceProgressLabel(x.source,x.count)}</div><i class="qm-icon">${x.icon}</i>
    </div>`).join("")}</div>`;
}
function brandedSiteDashboard(){
    const m=siteMetrics();
    const mapImage=siteMapImageUrl();
    const mapLayer=["all","buildings","systems"].includes(state.mapLayer)?state.mapLayer:"all";
    const mapZoom=Math.max(1,Math.min(3,Number(state.mapZoom)||1));
    const layoutLoading=state.siteLayout?.status==="loading";
    const mappedSystems=arr(m.inventory).filter(item=>
      /^[a-f0-9]{24}$/i.test(String(item?.id||"")) &&
      isElectromechanicalSystem(item)
    );
    const mapSubtitle=mapImage
      ? "תמונת האתר עם כל המערכות האלקטרומכאניות · שיוך למבנה מוצג כשהוא קיים · ניתן לגרור ולשמור כל פריט"
      : "עיר מבנים דינמית · Hover מציג תצוגת מבנה קבועה · לחיצה פותחת את המבנה · גרירה מזיזה את המפה";
    return `
      ${hero("site",`כרטיס אתר - ${state.site.name}`,"תמונת מצב · בקרה וביצוע בזמן אמת")}
      <div class="site-command">
        ${siteDetailsPanel()}
        ${quickModules(m)}
        <div class="command-top">
          <div class="command-main-column">
            <section class="command-panel map-panel">
              <div class="command-head"><div><div class="command-title">מפת אתר אינטראקטיבית</div><div class="command-sub">${mapSubtitle}</div></div><div class="map-head-actions">${mapImage?`<span class="map-layout-status" id="mapLayoutStatus">${layoutLoading?"טוען מיקומים…":state.siteLayout?.error||""}</span><button type="button" class="map-layout-btn" id="mapLayoutEdit" ${layoutLoading?"disabled":""}>מיקום מבנים ומערכות</button><button type="button" class="map-layout-btn save" id="mapLayoutSave" hidden>שמור מיקומים</button><button type="button" class="map-layout-btn cancel" id="mapLayoutCancel" hidden>בטל</button>`:""}<button class="command-link" data-go="buildings">רשימת מבנים ←</button></div></div>
              ${mapImage?`<div class="map-view-controls">
                <fieldset class="map-layer-filter" aria-label="סינון שכבות המפה">
                  <legend>תצוגה</legend>
                  <label><input type="radio" name="siteMapLayer" value="all" ${mapLayer==="all"?"checked":""}><span>הכל</span></label>
                  <label><input type="radio" name="siteMapLayer" value="buildings" ${mapLayer==="buildings"?"checked":""}><span>רק מבנים</span></label>
                  <label><input type="radio" name="siteMapLayer" value="systems" ${mapLayer==="systems"?"checked":""}><span>רק מערכות אלקטרומכאניות</span></label>
                </fieldset>
                <div class="map-zoom-controls" aria-label="הגדלת מפת האתר">
                  <span>זום</span>
                  <button type="button" id="mapZoomOut" aria-label="הקטן מפה">−</button>
                  <input type="range" id="mapZoomRange" min="100" max="300" step="5" value="${Math.round(mapZoom*100)}" aria-label="אחוז הגדלת מפה">
                  <button type="button" id="mapZoomIn" aria-label="הגדל מפה">+</button>
                  <button type="button" class="map-zoom-reset" id="mapZoomReset" title="חזרה לגודל מלא"><output id="mapZoomValue">${Math.round(mapZoom*100)}%</output></button>
                </div>
              </div>`:""}
              <div class="camp-map${mapImage?" has-site-photo":""}">
                <div class="camp-map-stage${mapImage?" has-site-photo":""}">${campusSvg(m)}</div>
                <div class="camp-building-preview" id="campBuildingPreview"></div>
                <div class="map-stat">
                  <strong>${sourceStatus("buildings")==="loading" ? "טוען מבנים…" : m.buildings.length+" מבנים"} · ${sourceStatus("rooms")==="loading" ? "טוען חדרים…" : m.rooms.length+" חדרים"} · ${sourceStatus("inventory")==="loading" ? "מערכות בטעינה" : mappedSystems.length+" מערכות אלקטרומכניות"}</strong>
                  <span>${sourceStatus("issues")==="loading" ? "תקלות בטעינה" : m.openIssues.length+" תקלות פתוחות"} · ${sourceStatus("paka")==="loading" ? "פק״עות בטעינה" : m.activePaka.length+" פק״עות פעילות"}</span>
                </div>
                <div class="map-legend"><span><i style="background:#31a58d"></i>תקין</span><span><i style="background:#ee5662"></i>מוקד תקלה</span><span><i style="background:#f2a62f"></i>בביצוע</span><span><i class="system-legend-dot"></i>מערכת אלקטרומכנית</span></div>
              </div>
            </section>
            ${attentionPanel(m)}
          </div>
          <section class="command-panel pulse-panel">
            <div class="command-head pulse-heading"><div><div class="command-title">דופק האתר</div></div></div>
            ${sitePulseRows(m)}
          </section>
        </div>
        <div class="command-execution-row">
          ${executionPipeline(m)}
          ${issueDonutPanel(m)}
        </div>
      </div>`;
}
function renderSiteSchedule(){
    state.screen="schedule";
    ensureBrandFloatLayer();
    renderShell(`
      ${hero("site",`לוח זמנים - ${state.site.name}`,`פרויקטים · פק״עות · אבני דרך · טיפולים · ביקורות${scheduleIncludeIssues?" · תקלות":""}`,scheduleHeroVisual())}
      <div class="site-command schedule-screen">
        ${siteTimelinePanel(true)}
      </div>
    `);
    bindTimelineClicks();
    bindEntityFilters("scheduleFilters");
    bindScheduleOptions();
}


function bindSiteQuickRoutes(){
    document.querySelectorAll('[data-go="schedule"]').forEach(el=>{
      el.onclick=e=>{e.preventDefault();e.stopPropagation();navigateScreen("schedule");};
    });
}

function safeRenderSiteDashboard(reason=""){
    if(state.screen!=="site") return true;
    if(window.__siteMapHoverActive){
      window.__siteMapPendingRender=true;
      return true;
    }
    try{
      renderSiteDashboard();
      return true;
    }catch(error){
      console.error("[SITEP DEBUG] DASHBOARD RENDER ERROR",reason,error);
      return false;
    }
}

function renderSiteDashboard(){
    state.screen="site";
    ensureBrandFloatLayer();
    renderShell(brandedSiteDashboard());
    bindPortalClicks();
    bindTimelineClicks();
    bindCampusMap();
    bindSiteQuickRoutes();
    warmStructureView();

}

function loadCoreSite(){
    /* DEBUG_START_SITEP */
    sitepDebug("OPEN SITE",{site:state.site,cacheBeforeLoad:getCache()});
    /* DEBUG_END_SITEP */
    /* Buildings are deliberately first and isolated from the rest:
       the site map becomes useful before the secondary dashboard data starts. */
    loadSiteSource("buildings")
      .catch(error=>console.error("[SITEP DEBUG] CARD LOAD ERROR buildings",error))
      .finally(()=>{
        ["floors","rooms","inventory","projects","milestones","budgetDetails","withdrawals","paka","reviews","treatments","issues","contracts"]
          .forEach(source=>loadSiteSource(source).catch(error=>console.error("[SITEP DEBUG] CARD LOAD ERROR "+source,error)));
      });
}

function projectPortfolioData(){
    const cache=getCache()||{};
    const rawProjects=arr(cache.projects);
    const rawById=new Map(rawProjects.filter(item=>item.id).map(item=>[String(item.id),item]));
    const groups=new Map();
    const resolvedName=row=>String(row?.projectName||row?.name||rawById.get(String(row?.projectId||""))?.name||"").trim();
    const ensure=(name,raw=null)=>{
        const projectName=String(name||"").trim();
        if(!projectName)return null;
        const key=normalize(projectName);
        if(!groups.has(key))groups.set(key,{name:projectName,raw:raw||{},orders:[],budgets:[],withdrawals:[],milestones:[]});
        const group=groups.get(key);
        if(raw&&Object.keys(raw).length)group.raw={...group.raw,...raw};
        return group;
    };
    rawProjects.forEach(raw=>{if(raw.name||raw.projectName)ensure(raw.name||raw.projectName,raw);});
    arr(cache.paka).forEach(order=>{const group=ensure(resolvedName(order));if(group)group.orders.push(order);});
    arr(cache.budgetDetails).forEach(budget=>{const group=ensure(resolvedName(budget));if(group)group.budgets.push(budget);});
    arr(cache.withdrawals).forEach(withdrawal=>{const group=ensure(resolvedName(withdrawal));if(group)group.withdrawals.push(withdrawal);});
    const orderProject=new Map();
    groups.forEach(group=>group.orders.forEach(order=>{
        if(order.id)orderProject.set(String(order.id),group);
        if(order.pakaNumber)orderProject.set(normalize(order.pakaNumber),group);
    }));
    arr(cache.milestones).forEach(milestone=>{
        const group=orderProject.get(String(milestone.pakaId||""))||orderProject.get(normalize(milestone.pakaName));
        if(group)group.milestones.push(milestone);
    });
    return [...groups.values()].map((group,index)=>{
        const raw=group.raw||{};
        const managerNames=unique([raw.projectManagerName,...group.orders.map(x=>x.projectManagerName),...group.withdrawals.map(x=>x.projectManagerName)]);
        const contractorNames=unique([...group.orders.map(x=>x.contractorName),...group.budgets.map(x=>x.contractorName),...group.withdrawals.map(x=>x.contractorName)]);
        const subjects=unique([...group.orders.map(x=>x.subjectName),...group.budgets.map(x=>x.subjectName),...group.withdrawals.map(x=>x.subjectName)]);
        const budgetSources=unique([raw.budgetSourceName,...group.budgets.map(x=>x.budgetSourceName)]);
        const starts=[itemDate(raw,["startTs","startDate"]),...group.orders.map(x=>itemDate(x,["actualStartTs","actualStartDate","plannedStartTs","plannedStartDate"]))].filter(Boolean);
        const ends=[itemDate(raw,["estimatedEndTs","estimatedEndDate","endTs","endDate"]),...group.orders.map(x=>itemDate(x,["actualEndTs","actualEndDate","plannedEndTs","plannedEndDate"]))].filter(Boolean);
        const budget=group.budgets.reduce((sum,row)=>sum+numberOrZero(row.amount),0);
        const spent=group.withdrawals.reduce((sum,row)=>sum+numberOrZero(row.amount),0);
        const progressValues=group.orders.map(order=>parseProgress(order.progress));
        const progress=progressValues.length?Math.round(progressValues.reduce((sum,value)=>sum+value,0)/progressValues.length):0;
        const status=raw.status||(group.orders.length?(group.orders.every(order=>isPakaClosed(order.status))?"הושלם":"בביצוע"):"בתכנון");
        const startTs=starts.length?Math.min(...starts):null;
        const estimatedEndTs=ends.length?Math.max(...ends):null;
        return {
            ...raw,
            id:raw.id||`project-${index+1}`,
            name:group.name,
            subjectName:subjects.join(" · "),
            projectManagerName:managerNames.join(" · "),
            contractorName:contractorNames.join(" · "),
            budgetSourceName:budgetSources.join(" · "),
            status,progress,startTs,estimatedEndTs,
            startDate:startTs?displayDate(startTs):"",
            estimatedEndDate:estimatedEndTs?displayDate(estimatedEndTs):"",
            workOrders:group.orders.length,
            openWorkOrders:group.orders.filter(order=>isPakaActive(order.status)).length,
            milestones:group.milestones.length,
            budget,spent,remaining:budget-spent,
            overdue:Boolean(normalize(status)==="באיחור"||(estimatedEndTs&&estimatedEndTs<Date.now()&&!isProjectInactive(status))),
            linkedOrders:group.orders
        };
    }).sort((a,b)=>numberOrZero(b.budget)-numberOrZero(a.budget)||a.name.localeCompare(b.name,"he"));
}

function renderProjects(){
    state.screen="projects";
    const items=projectPortfolioData();
    const active=items.filter(item=>!isProjectInactive(item.status));
    const totalBudget=items.reduce((sum,item)=>sum+item.budget,0);
    const totalSpent=items.reduce((sum,item)=>sum+item.spent,0);
    const byStatus=groupDistribution(items,item=>item.status||"לא הוגדר");
    const byBudget=groupDistribution(items,item=>item.name,item=>item.budget);
    renderShell(`<div class="entity-page projects-page">
        ${hero("buildings","פרויקטים",state.site.name,projectsHeroVisual())}
        <section class="kpis compact-kpis">
            ${kpiStatic("פרויקטים",items.length)}${kpiStatic("פעילים",active.length)}${kpiStatic("באיחור",items.filter(item=>item.overdue).length)}${kpiStatic("תקציב משויך",moneyShort(totalBudget))}
        </section>
        <section class="entity-dashboard two-columns">
            ${pieWidget("פרויקטים לפי סטטוס","מצב הפרויקטים לפי פקודות העבודה",byStatus,item=>statusColor(item.label,"project"),12)}
            ${segmentedBarWidget("תקציב לפי פרויקט",`הוצאות בפועל ${moneyShort(totalSpent)}`,byBudget)}
        </section>
        ${entityFilterBar("projectFilters",{search:"שם פרויקט, נושא, מנהל או קבלן",selects:[
            {key:"status",label:"סטטוס",values:items.map(x=>x.status)},
            {key:"subject",label:"נושא",values:items.map(x=>x.subjectName)},
            {key:"manager",label:"מנהל פרויקט",values:items.map(x=>x.projectManagerName)},
            {key:"contractor",label:"קבלן",values:items.map(x=>x.contractorName)}
        ]})}
        <section class="panel"><div class="panel-head"><div><div class="panel-title">פרויקטים במחנה</div><div class="panel-sub">${items.length} פרויקטים · מידע מאוחד מפרויקטים, פקודות עבודה ותקציב</div></div></div>
        ${recordsTable(["פרויקט","נושא","מנהל פרויקט","קבלן","פקודות","התחלה","סיום","סטטוס","ביצוע","תקציב","הוצאות"],items.map(item=>({
            id:item.id,
            search:[item.name,item.subjectName,item.projectManagerName,item.contractorName,item.status,item.budgetSourceName].join(" "),
            filter:{status:item.status,subject:item.subjectName,manager:item.projectManagerName,contractor:item.contractorName},
            values:[htmlCell(`<span class="table-topic">${topicIcon(item.subjectName||"פרויקט",item.subjectName||"פרויקט")}<b>${esc(item.name)}</b></span>`),item.subjectName||"—",item.projectManagerName||"—",item.contractorName||"—",item.workOrders,displayDate(item.startTs)||"—",displayDate(item.estimatedEndTs)||"—",htmlCell(statusBadge(item.overdue?"באיחור":item.status,"project")),`${item.progress}%`,moneyShort(item.budget),moneyShort(item.spent)]
        })),"project")}</section>
    </div>`);
    bindRecordRows(items,"project");
    bindEntityFilters("projectFilters");
}
function renderPaka(){
    state.screen="paka";
    const items=arr(getCache().paka);
    renderShell(`<div class="entity-page paka-page">
        ${hero("treatments","פקודות עבודה",state.site.name,workOrdersHeroVisual())}
        ${entityFilterBar("pakaFilters",{search:"פקודה, פרויקט או תיאור",selects:[
            {key:"status",label:"סטטוס",values:items.map(x=>x.status)},
            {key:"subject",label:"נושא",values:items.map(x=>x.subjectName)},
            {key:"manager",label:"מנהל פרויקט",values:items.map(x=>x.projectManagerName)},
            {key:"contractor",label:"קבלן",values:items.map(x=>x.contractorName)}
        ]})}
        <section class="panel"><div class="panel-head"><div><div class="panel-title">פקודות עבודה</div><div class="panel-sub">${items.length} פקודות · לחץ לפרטים</div></div></div>
        ${recordsTable(["פקודה","פרויקט","נושא","מנהל פרויקט","קבלן","התחלה","סיום","סטטוס","ביצוע"],items.map(item=>{
            const status=item.status||"לא הוגדר";
            return {id:item.id,search:[item.pakaNumber,item.projectName,item.subjectName,item.projectManagerName,item.contractorName,item.description,status].join(" "),filter:{status,subject:item.subjectName,manager:item.projectManagerName,contractor:item.contractorName},values:[
                htmlCell(`<span class="table-topic">${topicIcon(item.subjectName||"עבודה",item.subjectName)}<b>${esc(item.pakaNumber||item.name||"פקודה")}</b></span>`),
                item.projectName||"—",item.subjectName||"—",item.projectManagerName||"—",item.contractorName||"—",
                displayDate(item.plannedStartDate),displayDate(item.plannedEndDate),htmlCell(statusBadge(status,"paka")),item.progress?`${esc(item.progress)}${String(item.progress).includes("%")?"":"%"}`:"—"
            ]};
        }),"paka")}</section>
    </div>`);
    bindRecordRows(items,"paka");
    bindEntityFilters("pakaFilters");
}
function renderBudget(){
    state.screen="budget";
    const d=arr(getCache().budgetDetails),w=arr(getCache().withdrawals),t=budgetTotals()||{approved:0,drawn:0,remaining:0};
    const projectSpend=groupDistribution(w,x=>x.projectName||"ללא פרויקט",x=>numberOrZero(x.amount));
    const sourceBudget=groupDistribution(d,x=>x.budgetSourceName||x.engagementMethod||"מקור לא הוגדר",x=>numberOrZero(x.amount));
    const monthSpend=groupDistribution(w,x=>{const ts=itemDate(x,["entryTs","entryDate","createdTs","createdDate"]);return ts?new Date(ts).toLocaleDateString("he-IL",{month:"short",year:"numeric"}):"ללא תאריך";},x=>numberOrZero(x.amount));
    const recordTimestamp=row=>itemDate(row,["registrationTs","registrationDate","entryTs","entryDate","createdTs","createdDate"]);
    const timeFilter=row=>{const ts=recordTimestamp(row);return ts?String(new Date(ts).getFullYear()):"";};
    const monthFilter=row=>{const ts=recordTimestamp(row);return ts?new Date(ts).toLocaleDateString("he-IL",{month:"long",year:"numeric"}):"";};
    const budgetFilters={search:"פרויקט, נושא, קבלן או חוזה",selects:[
        {key:"project",label:"פרויקט",values:[...d,...w].map(x=>x.projectName)},
        {key:"source",label:"מקור / שיטה",values:[...d.map(x=>x.budgetSourceName||x.engagementMethod),...w.map(x=>x.subjectName)]},
        {key:"year",label:"שנה",values:[...d,...w].map(timeFilter)},
        {key:"month",label:"חודש",values:[...d,...w].map(monthFilter)}
    ]};
    renderShell(`<div class="entity-page budget-page">
        ${hero("maintenance","תקציב וביצוע",state.site.name,budgetExecutionHeroVisual())}
        <section class="kpis compact-kpis">${kpiStatic("תקציב",moneyShort(t.approved))}${kpiStatic("הוצאות",moneyShort(t.drawn))}${kpiStatic("יתרה",moneyShort(t.remaining))}${kpiStatic("רשומות הוצאה",w.length)}</section>
        <section class="entity-dashboard budget-dashboard">
            ${pieWidget("הוצאות לפי פרויקט","חלוקת ההוצאה בפועל",projectSpend)}
            ${segmentedBarWidget("תקציב לפי מקור","מקורות התקציב וההתקשרות",sourceBudget)}
            ${segmentedBarWidget("הוצאות לפי חודש","מגמת הוצאות חודשית",monthSpend)}
        </section>
        ${entityFilterBar("budgetFilters",budgetFilters)}
        <section class="panel budget-records-panel">
            <div class="budget-tabs" role="tablist"><button type="button" class="active" data-budget-tab="details">פירוט תקציבי <b>${d.length}</b></button><button type="button" data-budget-tab="withdrawals">הוצאות <b>${w.length}</b></button></div>
            <div data-budget-panel="details">
                ${recordsTable(["פרויקט","נושא","מקור","קבלן","סכום","סטטוס","תוקף חוזה"],d.map(item=>({id:item.id,search:[item.projectName,item.subjectName,item.requestName,item.budgetSourceName,item.engagementMethod,item.contractorName,item.contractTitle,item.approvalStatus].join(" "),filter:{project:item.projectName,source:item.budgetSourceName||item.engagementMethod,year:timeFilter(item),month:monthFilter(item)},values:[item.projectName||"—",item.subjectName||item.requestName||"—",item.budgetSourceName||item.engagementMethod||"—",item.contractorName||"—",moneyShort(item.amount),htmlCell(statusBadge(item.approvalStatus||"לא הוגדר")),displayDate(item.contractEndDate)||"—"]})),"budgetDetail")}
            </div>
            <div data-budget-panel="withdrawals" hidden>
                ${recordsTable(["פרויקט","נושא / תיאור","קבלן","סכום","תאריך","סטטוס","חשבונית"],w.map(item=>({id:item.id,search:[item.projectName,item.subjectName,item.description,item.contractorName,item.status,item.invoiceNumber].join(" "),filter:{project:item.projectName,source:item.subjectName,year:timeFilter(item),month:monthFilter(item)},values:[item.projectName||"—",item.subjectName||item.description||"—",item.contractorName||"—",moneyShort(item.amount),displayDate(item.entryDate||item.createdDate),htmlCell(statusBadge(item.status||"לא הוגדר")),item.invoiceNumber||"—"]})),"withdrawal")}
            </div>
        </section>
    </div>`);
    bindRecordRows(d,"budgetDetail");bindRecordRows(w,"withdrawal");
    bindEntityFilters("budgetFilters");
    document.querySelectorAll("[data-budget-tab]").forEach(button=>button.onclick=()=>{
        document.querySelectorAll("[data-budget-tab]").forEach(x=>x.classList.toggle("active",x===button));
        document.querySelectorAll("[data-budget-panel]").forEach(panel=>panel.hidden=panel.dataset.budgetPanel!==button.dataset.budgetTab);
    });
}

function bindPortalClicks(){
    document.querySelectorAll("[data-go]").forEach(element=>{
        element.onclick=(event)=>{
            event?.preventDefault?.();
            const screen=element.dataset.go;
            navigateScreen(screen);
        };
    });
}


/* =========================================================
   START
   ========================================================= */

const initialSiteId=APP_QS.get("siteId");

window.addEventListener("popstate",()=>{
    const params=new URLSearchParams(location.search);
    const siteId=params.get("siteId");
    if(!siteId){
        renderSites();
        return;
    }
    const site=state.sites.find(item=>String(item.id)===String(siteId));
    if(site && String(state.site?.id||"")!==String(site.id)){
        state.site=site;
        state.siteImageFailedKey="";
        state.mapLayer="all";
        state.mapZoom=1;
    }
    if(state.site) renderScreen(params.get("view")||"site");
});

async function startApp(){
    try{
        const cached=cachedSites();
        const canOpenCached=Boolean(
            initialSiteId &&
            cached.some(site=>String(site.id)===String(initialSiteId))
        );
        const freshData=Promise.allSettled([loadAssets(),fetchInitialSites(),fetchAppVersion()]);

        if(canOpenCached){
            SITES=cached;
            state.sites=cached;
            openSite(initialSiteId);
            freshData.then(()=>{
                state.sites=Array.isArray(SITES)?SITES:state.sites;
                const freshSite=state.sites.find(site=>String(site.id)===String(initialSiteId));
                if(freshSite)state.site=freshSite;
                safeRenderSiteDashboard("fresh site metadata");
            });
            return;
        }

        await freshData;
        state.sites=Array.isArray(SITES)?SITES:[];
        if(initialSiteId&&state.sites.some(site=>String(site.id)===String(initialSiteId)))openSite(initialSiteId);
        else renderSites();
    }catch(error){
        console.error("[siteP] startup failed", error);
        renderShell('<section class="panel"><div class="panel-title">טעינת הנתונים נכשלה</div><div class="panel-sub">'+esc(error.message||error)+'</div></section>');
    }
}

startApp();

