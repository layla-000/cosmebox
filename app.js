const TYPES = {
  skincare: { label: '기초', emoji: '🫧', categories: ['토너','로션','크림','에센스','앰플','기타'], images: ['외관'] },
  base: { label: '베이스', emoji: '🪞', categories: ['파운데이션','쿠션','컨실러','하이라이터','섀딩','기타'], images: ['외관','브랜드 발색샷','실제 발색샷'] },
  color: { label: '색조', emoji: '💋', categories: ['아이브로우','아이섀도우','팔레트','아이라이너','마스카라','블러셔','글리터','립','기타'], images: ['외관','브랜드 발색샷','실제 발색샷'] },
  perfume: { label: '향수', emoji: '🧴', categories: ['향수'], images: ['외관'] }
};

const viewTitles = { dashboard:'Dashboard', skincare:'기초', base:'베이스', color:'색조', perfume:'향수', wishlist:'Wishlist', search:'Search' };
const cfg = window.CosmeticBoxConfig || {};
const isConfigured = Boolean(cfg.supabaseUrl && cfg.supabasePublishableKey && !cfg.supabaseUrl.includes('YOUR_') && !cfg.supabasePublishableKey.includes('YOUR_'));
const sb = isConfigured && window.supabase ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabasePublishableKey) : null;
const BUCKET = cfg.storageBucket || 'cosmetic-images';
const IMAGE_MAIN_MAX = 1600;
const IMAGE_THUMB_MAX = 640;
const IMAGE_MAIN_QUALITY = 0.82;
const IMAGE_THUMB_QUALITY = 0.76;

let currentUser = null;
let state = { products: [], wishlist: [] };
let productEditId = null;
let wishEditId = null;
let detailId = null;
let pendingImageFiles = {};
let moveWishAfterProductSave = null;

function uid(){ return crypto.randomUUID(); }
function money(v){ const n=Number(v||0); return n ? `${n.toLocaleString('ko-KR')}원` : '—'; }
function esc(s=''){ return String(s).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c])); }
function parseTags(v=''){ return [...new Set(v.split(',').map(x=>x.trim()).filter(Boolean))]; }
function dateOrNull(v){ return v || null; }
function imageKey(label){ return label==='외관' ? 'exterior' : label==='브랜드 발색샷' ? 'brandSwatch' : 'realSwatch'; }
function thumbKey(key){ return `${key}Thumb`; }
function setBusy(button,busy,label='저장 중…'){ if(!button)return; if(busy){button.dataset.originalText=button.textContent;button.textContent=label;button.disabled=true;} else {button.textContent=button.dataset.originalText||button.textContent;button.disabled=false;} }
function showError(err, fallback='문제가 생겼어요.'){ console.error(err); alert(err?.message || fallback); }

function dbProductToUI(row){
  return {
    id: row.id, type: row.type, category: row.category, brand: row.brand || '', name: row.name,
    volume: row.volume || '', storage: row.storage_location || '', price: Number(row.purchase_price || 0),
    purchaseDate: row.purchase_date || '', tags: row.tags || [], memo: row.memo || '',
    fragranceNotes: row.fragrance_notes || '', imagePaths: row.image_paths || {}, images: {}, createdAt: row.created_at, updatedAt: row.updated_at
  };
}
function dbWishToUI(row){
  return {
    id: row.id, name: row.name, category: row.category, brand: row.brand || '', price: Number(row.price || 0),
    priority: row.priority, purchaseStatus: row.purchase_status, seller: row.seller || '', saleUrl: row.sale_url || '',
    purchaseDate: row.purchase_date || '', tags: row.tags || [], memo: row.memo || '', createdAt: row.created_at, updatedAt: row.updated_at
  };
}

async function signImagePaths(products){
  const paths = [...new Set(products.flatMap(p => Object.values(p.imagePaths || {}).filter(Boolean)))];
  if(!paths.length) return;
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(paths, 60 * 60 * 24);
  if(error){ console.warn('Signed image URL creation failed:', error); return; }
  const map = new Map((data || []).map(item => [item.path, item.signedUrl]));
  for(const p of products){
    p.images = {};
    for(const [key,path] of Object.entries(p.imagePaths || {})) p.images[key] = map.get(path) || '';
  }
}

let reloadPromise = null;

function isJwtFutureError(err){
  const code = String(err?.code || '');
  const message = String(err?.message || '').toLowerCase();
  return code === 'PGRST303' && message.includes('jwt issued at future');
}

function sleep(ms){ return new Promise(resolve => setTimeout(resolve, ms)); }

async function refreshAuthSessionForClockSkew(){
  // Give a small clock skew a moment to settle before asking Auth for a fresh JWT.
  await sleep(1500);
  const { data, error } = await sb.auth.refreshSession();
  if(error) throw error;
  const session = data?.session || null;
  if(!session?.user) throw new Error('로그인 세션을 갱신하지 못했어요. 다시 로그인해 주세요.');
  currentUser = session.user;
  setAuthUI(session.user);
  return session;
}

async function loadProtectedTablesOnce(){
  const [productsRes, wishlistRes] = await Promise.all([
    sb.from('cosmetic_items').select('*').eq('user_id', currentUser.id).order('updated_at', { ascending:false }),
    sb.from('cosmetic_wishlist').select('*').eq('user_id', currentUser.id).order('updated_at', { ascending:false })
  ]);

  // Throw the first auth/data error so the caller can decide whether it is safe to retry.
  if(productsRes.error) throw productsRes.error;
  if(wishlistRes.error) throw wishlistRes.error;
  return { productsRes, wishlistRes };
}

async function reloadInternal(){
  if(!currentUser) return;

  // Make sure the browser client has a live session before hitting RLS-protected tables.
  const { data: sessionData, error: sessionError } = await sb.auth.getSession();
  if(sessionError) throw sessionError;
  const sessionUser = sessionData?.session?.user || null;
  if(!sessionUser){
    setAuthUI(null);
    throw new Error('로그인 세션을 확인할 수 없어요. 다시 로그인해 주세요.');
  }
  currentUser = sessionUser;

  let result;
  try{
    result = await loadProtectedTablesOnce();
  }catch(err){
    if(!isJwtFutureError(err)) throw err;
    console.warn('Supabase JWT clock skew detected. Refreshing session and retrying once.', err);
    await refreshAuthSessionForClockSkew();
    result = await loadProtectedTablesOnce();
  }

  state.products = (result.productsRes.data || []).map(dbProductToUI);
  state.wishlist = (result.wishlistRes.data || []).map(dbWishToUI);
  await signImagePaths(state.products);
  renderAll();
}

async function reload(){
  // Login + auth events can fire almost together. Share one in-flight reload instead
  // of issuing duplicate RLS requests with different token timing.
  if(reloadPromise) return reloadPromise;
  reloadPromise = reloadInternal().finally(() => { reloadPromise = null; });
  return reloadPromise;
}

function showView(view){
  document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id===`view-${view}`));
  document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));
  document.getElementById('pageTitle').textContent=viewTitles[view]||view;
  document.getElementById('sidebar').classList.remove('open');
  if(view==='search') refreshSearchFilters();
}
function emptyHTML(text='아직 등록된 항목이 없어요.'){ return `<div class="empty-state">${text}</div>`; }
function cardHTML(p){
  const t=TYPES[p.type], exterior=p.images?.exteriorThumb||p.images?.exterior||'', brandSwatch=p.images?.brandSwatchThumb||p.images?.brandSwatch||'', split=['base','color'].includes(p.type);
  const image=split
    ? `<div class="card-image split"><div class="image-half">${exterior?`<img src="${exterior}" alt="${esc(p.name)} 외관" loading="lazy" decoding="async">`:`<span class="placeholder-art">${t.emoji}</span>`}</div><div class="image-half">${brandSwatch?`<img src="${brandSwatch}" alt="${esc(p.name)} 브랜드 발색샷" loading="lazy" decoding="async">`:`<span class="placeholder-art">🎨</span>`}</div><span class="card-badge">${esc(p.category)}</span></div>`
    : `<div class="card-image">${exterior?`<img src="${exterior}" alt="${esc(p.name)} 외관" loading="lazy" decoding="async">`:`<span class="placeholder-art">${t.emoji}</span>`}<span class="card-badge">${esc(p.category)}</span></div>`;
  return `<article class="product-card" data-product-id="${p.id}">${image}<div class="card-body"><div class="card-kicker">${esc(p.brand||t.label)}</div><h3>${esc(p.name)}</h3><div class="card-meta">${esc(p.volume||'용량 미등록')} · ${esc(p.storage||'보관 장소 미등록')}</div><div class="card-tags">${(p.tags||[]).slice(0,4).map(x=>`<span>#${esc(x)}</span>`).join('')}</div></div></article>`;
}
function renderCategoryChips(type){ const box=document.getElementById(`${type}Chips`); box.innerHTML=['전체',...TYPES[type].categories].map((c,i)=>`<button class="chip ${i===0?'active':''}" data-category-filter="${esc(c)}" data-type="${type}">${esc(c)}</button>`).join(''); }
function renderType(type,category='전체'){ const list=state.products.filter(p=>p.type===type&&(category==='전체'||p.category===category)); document.getElementById(`${type}Grid`).innerHTML=list.length?list.map(cardHTML).join(''):emptyHTML(`${TYPES[type].label} 제품이 아직 없어요.`); }
function renderWishlist(){
  const pr=document.getElementById('wishPriorityFilter').value, st=document.getElementById('wishStatusFilter').value;
  const list=state.wishlist.filter(w=>(!pr||w.priority===pr)&&(!st||w.purchaseStatus===st));
  document.getElementById('wishlistList').innerHTML=list.length?list.map(w=>`<article class="wish-row" data-wish-id="${w.id}"><div class="priority ${w.priority==='가져야해'?'hot':''}">${w.priority==='가져야해'?'🔥 가져야해':esc(w.priority)}</div><div><h3>${esc(w.name)}</h3><p>${esc(w.brand||'브랜드 미등록')} · ${esc(w.category)} · <span class="purchase-status-badge">${esc(w.purchaseStatus)}</span></p></div><div class="wish-price">${money(w.price)}</div><div><p>${w.seller?esc(w.seller):'판매처 미등록'}${w.purchaseDate?` · ${esc(w.purchaseDate)}`:''}</p></div><div class="wish-actions">${w.saleUrl?`<button data-open-link="${encodeURIComponent(w.saleUrl)}">판매처 ↗</button>`:''}${w.purchaseStatus==='구매!'&&w.category!=='기타'?`<button class="move-button" data-move-wish="${w.id}">보유함으로 이동</button>`:''}<button data-edit-wish="${w.id}">수정</button></div></article>`).join(''):emptyHTML('위시리스트가 비어 있어요.');
}
function renderStats(){
  const s=state.products.filter(p=>p.type==='skincare'), b=state.products.filter(p=>p.type==='base'), c=state.products.filter(p=>p.type==='color'), p=state.products.filter(p=>p.type==='perfume');
  const cards={skincare:document.querySelector('[data-stat="skincare"]'),base:document.querySelector('[data-stat="base"]'),color:document.querySelector('[data-stat="color"]'),perfume:document.querySelector('[data-stat="perfume"]')};
  cards.skincare.querySelector('.stat-head b').textContent=s.length; cards.base.querySelector('.stat-head b').textContent=b.length; cards.color.querySelector('.stat-head b').textContent=c.length; cards.perfume.querySelector('.stat-head b').textContent=p.length;
  const sr=cards.skincare.querySelectorAll('.stat-row strong'); sr[0].textContent=s.filter(x=>x.category==='토너').length; sr[1].textContent=s.filter(x=>x.category==='크림').length; sr[2].textContent=s.filter(x=>['에센스','앰플'].includes(x.category)).length;
  const br=cards.base.querySelectorAll('.stat-row strong'); br[0].textContent=b.filter(x=>x.category==='파운데이션').length; br[1].textContent=b.filter(x=>x.category==='쿠션').length; br[2].textContent=b.filter(x=>x.category==='컨실러').length;
  const cr=cards.color.querySelectorAll('.stat-row strong'); cr[0].textContent=c.filter(x=>['아이브로우','아이섀도우','팔레트','아이라이너','마스카라','글리터'].includes(x.category)).length; cr[1].textContent=c.filter(x=>x.category==='블러셔').length; cr[2].textContent=c.filter(x=>x.category==='립').length;
  const pr=cards.perfume.querySelectorAll('.stat-row strong'); if(pr[0])pr[0].textContent=p.length;
  document.querySelector('.wish-stat').innerHTML=`${state.wishlist.length} <small>items</small>`;
  document.querySelector('[data-stat="wishlist"] p:not(.eyebrow) strong').textContent=state.wishlist.filter(x=>x.priority==='가져야해').length;
}
function renderRecent(){ document.getElementById('recentGrid').innerHTML=state.products.length?state.products.slice(0,6).map(cardHTML).join(''):emptyHTML('첫 화장품을 등록해 보세요.'); }
function renderAll(){ renderType('skincare'); renderType('base'); renderType('color'); renderType('perfume'); renderWishlist(); renderStats(); renderRecent(); refreshSearchFilters(); runSearch(); }

function buildImageInputs(type,existingImages={}){
  const box=document.getElementById('productImageInputs');
  box.innerHTML=TYPES[type].images.map(label=>{const key=imageKey(label),src=existingImages[key]||'';return `<div class="image-picker"><small>${label}</small><div class="image-preview" id="preview-${key}">${src?`<img src="${src}" alt="${label}" decoding="async">`:`<span>${label==='외관'?TYPES[type].emoji:'🎨'}</span>`}</div><input type="file" accept="image/*" data-image-key="${key}"></div>`}).join('');
  box.querySelectorAll('input[type=file]').forEach(input=>input.addEventListener('change',()=>{
    const key=input.dataset.imageKey, file=input.files?.[0]; if(!file)return;
    pendingImageFiles[key]=file;
    const preview=document.getElementById(`preview-${key}`), url=URL.createObjectURL(file);
    preview.innerHTML=`<img src="${url}" alt="미리보기">`;
  }));
}
function openProductForm(type,prefill=null){
  const p=prefill&&prefill.id?prefill:null; productEditId=p?.id||null; pendingImageFiles={};
  document.getElementById('productForm').reset(); document.getElementById('productType').value=type;
  document.getElementById('productModalEyebrow').textContent=productEditId?'EDIT ITEM':'NEW ITEM';
  document.getElementById('productModalTitle').textContent=`${TYPES[type].label} ${productEditId?'수정':'등록'}`;
  document.getElementById('productCategory').innerHTML=`<option value="">선택</option>${TYPES[type].categories.map(x=>`<option>${x}</option>`).join('')}`;
  const source=p||prefill||{};
  const categoryLabel=document.getElementById('productCategoryLabel');
  categoryLabel.hidden=type==='perfume';
  document.getElementById('productCategory').value=type==='perfume'?'향수':(source.category||''); document.getElementById('productBrand').value=source.brand||''; document.getElementById('productName').value=source.name||'';
  document.getElementById('productVolume').value=source.volume||''; document.getElementById('productStorage').value=source.storage||''; document.getElementById('productPrice').value=source.price||'';
  document.getElementById('productPurchaseDate').value=source.purchaseDate||''; document.getElementById('productTags').value=(source.tags||[]).join(', '); document.getElementById('productMemo').value=source.memo||'';
  const fragranceWrap=document.getElementById('fragranceNotesWrap');
  fragranceWrap.hidden=type!=='perfume';
  document.getElementById('productFragranceNotes').value=source.fragranceNotes||'';
  buildImageInputs(type,source.images||{}); document.getElementById('deleteProduct').hidden=!productEditId; document.getElementById('productModal').hidden=false;
}
function openWishForm(w=null){
  wishEditId=w?.id||null; document.getElementById('wishlistForm').reset(); document.getElementById('wishlistModalTitle').textContent=wishEditId?'위시리스트 수정':'위시리스트 등록';
  const src=w||{}; document.getElementById('wishName').value=src.name||''; document.getElementById('wishCategory').value=src.category||''; document.getElementById('wishBrand').value=src.brand||'';
  document.getElementById('wishPrice').value=src.price||''; document.getElementById('wishPriority').value=src.priority||'보통'; document.getElementById('wishPurchaseStatus').value=src.purchaseStatus||'아직못삼';
  document.getElementById('wishSeller').value=src.seller||''; document.getElementById('wishSaleUrl').value=src.saleUrl||''; document.getElementById('wishPurchaseDate').value=src.purchaseDate||'';
  document.getElementById('wishTags').value=(src.tags||[]).join(', '); document.getElementById('wishMemo').value=src.memo||''; document.getElementById('deleteWish').hidden=!wishEditId; document.getElementById('wishlistModal').hidden=false;
}
function closeModal(id){ document.getElementById(id).hidden=true; }
function detailGallery(p){ return `<div class="detail-gallery">${TYPES[p.type].images.map(label=>{const key=imageKey(label),src=p.images?.[key]||'';return `<figure>${src?`<img src="${src}" alt="${label}" decoding="async">`:`<div class="detail-placeholder">${label==='외관'?TYPES[p.type].emoji:'🎨'}</div>`}<figcaption>${label}</figcaption></figure>`}).join('')}</div>`; }
function openDetail(id){
  const p=state.products.find(x=>x.id===id); if(!p)return; detailId=id; document.getElementById('detailEyebrow').textContent=TYPES[p.type].label.toUpperCase(); document.getElementById('detailTitle').textContent=p.name;
  document.getElementById('detailContent').innerHTML=`${detailGallery(p)}<div class="detail-grid"><div class="detail-row"><span>카테고리</span><strong>${esc(p.category)}</strong></div><div class="detail-row"><span>브랜드</span><strong>${esc(p.brand||'—')}</strong></div><div class="detail-row"><span>용량</span><strong>${esc(p.volume||'—')}</strong></div><div class="detail-row"><span>보관 장소</span><strong>${esc(p.storage||'—')}</strong></div><div class="detail-row"><span>구매 가격</span><strong>${money(p.price)}</strong></div><div class="detail-row"><span>구매일</span><strong>${esc(p.purchaseDate||'—')}</strong></div>${p.type==='perfume'?`<div class="detail-row span-2"><span>향조 노트</span><strong>${esc(p.fragranceNotes||'—')}</strong></div>`:''}</div>${p.memo?`<div class="detail-memo">${esc(p.memo)}</div>`:''}<div class="detail-tags">${(p.tags||[]).map(x=>`<span>#${esc(x)}</span>`).join('')}</div>`;
  document.getElementById('detailModal').hidden=false;
}

function selectedValues(container){ return [...document.querySelectorAll(`#${container} input:checked`)].map(x=>x.value); }
function chipChecks(values){ return values.length?values.map(v=>`<label class="checkbox-chip"><input type="checkbox" value="${esc(v)}"><span>${esc(v)}</span></label>`).join(''):'<span class="card-meta">등록된 값이 없어요.</span>'; }
function refreshSearchFilters(){
  const brands=[...new Set(state.products.map(x=>x.brand).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko'));
  const tags=[...new Set(state.products.flatMap(x=>x.tags||[]))].sort((a,b)=>a.localeCompare(b,'ko'));
  const cats=[...new Set(Object.values(TYPES).flatMap(x=>x.categories))]; const typeBox=document.getElementById('searchTypeFilters');
  if(!typeBox.innerHTML){ typeBox.innerHTML=chipChecks(Object.keys(TYPES).map(k=>TYPES[k].label)); [...typeBox.querySelectorAll('input')].forEach((input,i)=>input.value=Object.keys(TYPES)[i]); }
  const checkedBrands=selectedValues('searchBrandFilters'), checkedTags=selectedValues('searchTagFilters'), checkedCats=selectedValues('searchCategoryFilters');
  document.getElementById('searchBrandFilters').innerHTML=chipChecks(brands); document.getElementById('searchTagFilters').innerHTML=chipChecks(tags); document.getElementById('searchCategoryFilters').innerHTML=chipChecks(cats);
  for(const v of checkedBrands){const el=[...document.querySelectorAll('#searchBrandFilters input')].find(x=>x.value===v);if(el)el.checked=true;}
  for(const v of checkedTags){const el=[...document.querySelectorAll('#searchTagFilters input')].find(x=>x.value===v);if(el)el.checked=true;}
  for(const v of checkedCats){const el=[...document.querySelectorAll('#searchCategoryFilters input')].find(x=>x.value===v);if(el)el.checked=true;}
}
function runSearch(){
  const q=(document.getElementById('searchKeyword').value||'').trim().toLowerCase(); const types=selectedValues('searchTypeFilters'),brands=selectedValues('searchBrandFilters'),tags=selectedValues('searchTagFilters'),cats=selectedValues('searchCategoryFilters');
  const out=state.products.filter(p=>{const hay=[p.name,p.brand,p.memo,p.category,p.fragranceNotes||'',...(p.tags||[])].join(' ').toLowerCase();if(q&&!hay.includes(q))return false;if(types.length&&!types.includes(p.type))return false;if(brands.length&&!brands.includes(p.brand))return false;if(cats.length&&!cats.includes(p.category))return false;if(tags.length&&!tags.every(t=>(p.tags||[]).includes(t)))return false;return true;});
  document.getElementById('searchResults').innerHTML=out.length?out.map(cardHTML).join(''):emptyHTML('조건에 맞는 제품이 없어요.'); const active=types.length+brands.length+tags.length+cats.length+(q?1:0);
  document.getElementById('searchSummary').textContent=active?`${out.length}개의 제품을 찾았어요. 선택한 조건은 모두 함께 적용됩니다.`:`전체 ${out.length}개의 제품을 표시하고 있어요.`;
}
function resetSearch(){ document.getElementById('searchKeyword').value=''; document.querySelectorAll('#view-search input[type=checkbox]').forEach(x=>x.checked=false); runSearch(); }

function loadBitmap(file){
  return new Promise((resolve,reject)=>{
    const url=URL.createObjectURL(file), img=new Image();
    img.onload=()=>{ URL.revokeObjectURL(url); resolve(img); };
    img.onerror=()=>{ URL.revokeObjectURL(url); reject(new Error('이미지를 읽지 못했어요. JPG/PNG/WebP 이미지를 사용해 주세요.')); };
    img.src=url;
  });
}
async function resizeImage(file,maxSide,quality){
  const img=await loadBitmap(file);
  const scale=Math.min(1,maxSide/Math.max(img.naturalWidth||img.width,img.naturalHeight||img.height));
  const width=Math.max(1,Math.round((img.naturalWidth||img.width)*scale));
  const height=Math.max(1,Math.round((img.naturalHeight||img.height)*scale));
  const canvas=document.createElement('canvas'); canvas.width=width; canvas.height=height;
  const ctx=canvas.getContext('2d',{alpha:false}); ctx.drawImage(img,0,0,width,height);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',quality));
  if(!blob) throw new Error('이미지 최적화에 실패했어요.');
  return blob;
}
async function uploadBlob(path,blob){
  const {error}=await sb.storage.from(BUCKET).upload(path,blob,{cacheControl:'31536000',upsert:false,contentType:'image/webp'});
  if(error) throw error;
}
async function uploadProductImages(productId, existingPaths={}){
  const newPaths={...existingPaths}, oldPathsToDelete=[];
  for(const [key,file] of Object.entries(pendingImageFiles)){
    const stamp=`${Date.now()}-${Math.random().toString(36).slice(2,7)}`;
    const mainPath=`${currentUser.id}/${productId}/${key}-${stamp}.webp`;
    const thumbPath=`${currentUser.id}/${productId}/${key}-thumb-${stamp}.webp`;
    const [mainBlob,thumbBlob]=await Promise.all([
      resizeImage(file,IMAGE_MAIN_MAX,IMAGE_MAIN_QUALITY),
      resizeImage(file,IMAGE_THUMB_MAX,IMAGE_THUMB_QUALITY)
    ]);
    await Promise.all([uploadBlob(mainPath,mainBlob),uploadBlob(thumbPath,thumbBlob)]);
    if(newPaths[key]) oldPathsToDelete.push(newPaths[key]);
    if(newPaths[thumbKey(key)]) oldPathsToDelete.push(newPaths[thumbKey(key)]);
    newPaths[key]=mainPath; newPaths[thumbKey(key)]=thumbPath;
  }
  return {newPaths,oldPathsToDelete};
}
async function removeStoragePaths(paths){ const clean=[...new Set((paths||[]).filter(Boolean))]; if(!clean.length)return; const {error}=await sb.storage.from(BUCKET).remove(clean); if(error) console.warn('Image cleanup failed:',error); }

async function moveWishToCollection(id){ const w=state.wishlist.find(x=>x.id===id); if(!w)return; const map={'기초':'skincare','베이스':'base','색조':'color','향수':'perfume'}, type=map[w.category]; if(!type)return; openProductForm(type,{name:w.name,brand:w.brand,price:w.price,purchaseDate:w.purchaseDate,tags:w.tags,memo:w.memo}); moveWishAfterProductSave=id; }

function setAuthUI(user){
  currentUser=user||null; document.getElementById('authGate').hidden=Boolean(user); document.querySelector('.app-shell').classList.toggle('app-locked',!user);
  if(user){ const email=user.email||'user'; document.getElementById('accountEmail').textContent=email; document.getElementById('accountButton').textContent=email.slice(0,2).toUpperCase(); }
}
async function initAuth(){
  if(!isConfigured || !sb){ document.getElementById('authConfigNote').hidden=false; document.getElementById('loginForm').querySelectorAll('input,button').forEach(el=>el.disabled=true); return; }

  const { data:{session}, error } = await sb.auth.getSession();
  if(error) throw error;
  setAuthUI(session?.user || null);
  if(session?.user) await reload();

  // Do not await Supabase API calls inside onAuthStateChange.
  // Current supabase-js can deadlock / race when async API work is performed there.
  sb.auth.onAuthStateChange((event, session) => {
    const user = session?.user || null;
    setAuthUI(user);

    if(event === 'SIGNED_OUT'){
      state = { products:[], wishlist:[] };
      renderAll();
      showView('dashboard');
      return;
    }

    // Covers cross-tab sign-in and refreshed sessions without doing async work
    // inside the auth callback itself.
    if(event === 'TOKEN_REFRESHED' && user){
      setTimeout(() => {
        reload().catch(e => showError(e, '데이터를 불러오지 못했어요.'));
      }, 0);
    }
  });
}

// Navigation and UI events
for(const b of document.querySelectorAll('[data-view]')) b.addEventListener('click',()=>showView(b.dataset.view));
for(const b of document.querySelectorAll('[data-view-jump]')) b.addEventListener('click',()=>{showView(b.dataset.viewJump);if(b.dataset.viewJump==='search'){const q=document.getElementById('dashboardSearch').value.trim();if(q)document.getElementById('searchKeyword').value=q;runSearch();}});
document.getElementById('menuButton').addEventListener('click',()=>document.getElementById('sidebar').classList.toggle('open')); document.getElementById('sidebarScrim').addEventListener('click',()=>document.getElementById('sidebar').classList.remove('open'));
for(const b of document.querySelectorAll('[data-add-type]')) b.addEventListener('click',()=>b.dataset.addType==='wishlist'?openWishForm():openProductForm(b.dataset.addType));
for(const b of document.querySelectorAll('[data-close-modal]')) b.addEventListener('click',()=>closeModal(b.dataset.closeModal));
for(const modal of document.querySelectorAll('.modal')) modal.addEventListener('click',e=>{if(e.target===modal)modal.hidden=true;});
document.getElementById('dashboardSearch').addEventListener('keydown',e=>{if(e.key==='Enter'){document.getElementById('searchKeyword').value=e.currentTarget.value.trim();showView('search');runSearch();}});
for(const type of Object.keys(TYPES)){renderCategoryChips(type);document.getElementById(`${type}Chips`).addEventListener('click',e=>{const b=e.target.closest('[data-category-filter]');if(!b)return;document.querySelectorAll(`#${type}Chips .chip`).forEach(x=>x.classList.toggle('active',x===b));renderType(type,b.dataset.categoryFilter);});}
document.getElementById('wishPriorityFilter').addEventListener('change',renderWishlist); document.getElementById('wishStatusFilter').addEventListener('change',renderWishlist);
document.addEventListener('click',e=>{const card=e.target.closest('[data-product-id]');if(card&&!e.target.closest('button'))openDetail(card.dataset.productId);const editWish=e.target.closest('[data-edit-wish]');if(editWish)openWishForm(state.wishlist.find(x=>x.id===editWish.dataset.editWish));const move=e.target.closest('[data-move-wish]');if(move)moveWishToCollection(move.dataset.moveWish);const link=e.target.closest('[data-open-link]');if(link)window.open(decodeURIComponent(link.dataset.openLink),'_blank','noopener');});

document.getElementById('productForm').addEventListener('submit',async e=>{
  e.preventDefault(); if(!currentUser)return; const submit=e.submitter; setBusy(submit,true);
  try{
    const type=document.getElementById('productType').value, existing=state.products.find(x=>x.id===productEditId), productId=productEditId||uid();
    const category=document.getElementById('productCategory').value, name=document.getElementById('productName').value.trim(); if(!category||!name)throw new Error('카테고리와 이름은 필수예요.');
    const {newPaths,oldPathsToDelete}=await uploadProductImages(productId,existing?.imagePaths||{});
    const payload={id:productId,user_id:currentUser.id,type,category,brand:document.getElementById('productBrand').value.trim(),name,volume:document.getElementById('productVolume').value.trim(),storage_location:document.getElementById('productStorage').value.trim(),purchase_price:Number(document.getElementById('productPrice').value||0),purchase_date:dateOrNull(document.getElementById('productPurchaseDate').value),tags:parseTags(document.getElementById('productTags').value),memo:document.getElementById('productMemo').value.trim(),fragrance_notes:type==='perfume'?document.getElementById('productFragranceNotes').value.trim():'',image_paths:newPaths,updated_at:new Date().toISOString()};
    const {error}=await sb.from('cosmetic_items').upsert(payload,{onConflict:'id'}); if(error)throw error; await removeStoragePaths(oldPathsToDelete);
    if(moveWishAfterProductSave){const {error:werr}=await sb.from('cosmetic_wishlist').delete().eq('id',moveWishAfterProductSave);if(werr)throw werr;moveWishAfterProductSave=null;}
    closeModal('productModal'); await reload(); showView(type);
  }catch(err){showError(err,'화장품을 저장하지 못했어요.');}finally{setBusy(submit,false);}
});

document.getElementById('wishlistForm').addEventListener('submit',async e=>{
  e.preventDefault(); if(!currentUser)return; const submit=e.submitter; setBusy(submit,true);
  try{
    const id=wishEditId||uid(),name=document.getElementById('wishName').value.trim(),category=document.getElementById('wishCategory').value;if(!name||!category)throw new Error('이름과 카테고리는 필수예요.');
    const payload={id,user_id:currentUser.id,name,category,brand:document.getElementById('wishBrand').value.trim(),price:Number(document.getElementById('wishPrice').value||0),priority:document.getElementById('wishPriority').value,purchase_status:document.getElementById('wishPurchaseStatus').value,seller:document.getElementById('wishSeller').value.trim(),sale_url:document.getElementById('wishSaleUrl').value.trim(),purchase_date:dateOrNull(document.getElementById('wishPurchaseDate').value),tags:parseTags(document.getElementById('wishTags').value),memo:document.getElementById('wishMemo').value.trim(),updated_at:new Date().toISOString()};
    const {error}=await sb.from('cosmetic_wishlist').upsert(payload,{onConflict:'id'});if(error)throw error;closeModal('wishlistModal');await reload();showView('wishlist');
  }catch(err){showError(err,'위시리스트를 저장하지 못했어요.');}finally{setBusy(submit,false);}
});

document.getElementById('deleteProduct').addEventListener('click',async()=>{if(!productEditId||!confirm('이 화장품을 삭제할까요?'))return;try{const p=state.products.find(x=>x.id===productEditId);const{error}=await sb.from('cosmetic_items').delete().eq('id',productEditId);if(error)throw error;await removeStoragePaths(Object.values(p?.imagePaths||{}));closeModal('productModal');await reload();}catch(e){showError(e,'삭제하지 못했어요.');}});
document.getElementById('deleteWish').addEventListener('click',async()=>{if(!wishEditId||!confirm('이 위시리스트 항목을 삭제할까요?'))return;try{const{error}=await sb.from('cosmetic_wishlist').delete().eq('id',wishEditId);if(error)throw error;closeModal('wishlistModal');await reload();}catch(e){showError(e,'삭제하지 못했어요.');}});
document.getElementById('editDetailButton').addEventListener('click',()=>{const p=state.products.find(x=>x.id===detailId);if(!p)return;closeModal('detailModal');openProductForm(p.type,p);});
document.getElementById('runSearch').addEventListener('click',runSearch); document.getElementById('resetSearch').addEventListener('click',resetSearch); document.getElementById('searchKeyword').addEventListener('keydown',e=>{if(e.key==='Enter')runSearch();});

document.getElementById('loginForm').addEventListener('submit',async e=>{e.preventDefault();if(!sb)return;const button=e.submitter,message=document.getElementById('authMessage');setBusy(button,true,'로그인 중…');message.textContent='';try{const email=document.getElementById('loginEmail').value.trim(),password=document.getElementById('loginPassword').value;const{data,error}=await sb.auth.signInWithPassword({email,password});if(error)throw error;if(!data?.session?.user)throw new Error('로그인 세션이 생성되지 않았어요.');setAuthUI(data.session.user);await reload();}catch(err){console.error(err);message.textContent=err?.message||'로그인하지 못했어요. 이메일과 비밀번호를 확인해 주세요.';}finally{setBusy(button,false);}});
document.getElementById('accountButton').addEventListener('click',()=>{const pop=document.getElementById('accountPopover');pop.hidden=!pop.hidden;});
document.getElementById('logoutButton').addEventListener('click',async()=>{document.getElementById('accountPopover').hidden=true;if(sb)await sb.auth.signOut();});
document.addEventListener('click',e=>{if(!e.target.closest('.account-menu'))document.getElementById('accountPopover').hidden=true;});

renderAll();
initAuth().catch(e=>showError(e,'Cosmetic Box를 시작하지 못했어요.'));
