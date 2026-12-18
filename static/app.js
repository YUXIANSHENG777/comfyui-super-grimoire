/* ========== 超级无敌魔导书 - 应用逻辑 ========== */
// 核心依赖在 app-core.js 中加载：ICONS, icon, S, QW, el, qs, qsa, esc, toast, api, 存储函数等
function toggleFav(en){if(S.favs[en])delete S.favs[en];else S.favs[en]=true;saveFavs();renderFavs();if(!S.isSearching)renderGrid();}
function isSelected(en,panel){var a=panel==='negative'?S.negTags:S.posTags;for(var i=0;i<a.length;i++)if(a[i].en===en)return true;return false;}
function findZh(en){if(!S.allData)return null;for(var ci=0;ci<S.allData.categories.length;ci++){var c=S.allData.categories[ci];for(var si=0;si<c.subcategories.length;si++){var sc=c.subcategories[si];for(var ti=0;ti<sc.tags.length;ti++)if(sc.tags[ti].en===en)return sc.tags[ti].zh;}}return null;}
function findCat(en){if(!S.allData)return null;for(var ci=0;ci<S.allData.categories.length;ci++){var c=S.allData.categories[ci];for(var si=0;si<c.subcategories.length;si++){var sc=c.subcategories[si];for(var ti=0;ti<sc.tags.length;ti++)if(sc.tags[ti].en===en)return {category:c.name,subcategory:sc.name};}}return null;}
function saveLocked(){var d={pos:[],neg:[]};for(var i=0;i<S.posTags.length;i++){var t=S.posTags[i];if(t.locked)d.pos.push({en:t.en,zh:t.zh,weight:t.weight,category:t.category,subcategory:t.subcategory,locked:true});}for(var i=0;i<S.negTags.length;i++){var t=S.negTags[i];if(t.locked)d.neg.push({en:t.en,zh:t.zh,weight:t.weight,category:t.category,subcategory:t.subcategory,locked:true});}localStorage.setItem('grimoire2_locked',JSON.stringify(d));}
function loadLocked(){try{var d=JSON.parse(localStorage.getItem('grimoire2_locked')||'null');if(d){S.posTags=d.pos||[];S.negTags=d.neg||[];}}catch(e){}}
function addTag(en,zh,panel){var a=panel==='negative'?S.negTags:S.posTags;for(var i=0;i<a.length;i++)if(a[i].en===en)return;var info=findCat(en)||{};_pushUndo();a.push({en:en,zh:zh||en,weight:1.0,category:info.category||'',subcategory:info.subcategory||''});refreshPanel(panel);updatePreview();if(!S.isSearching)renderGrid();saveLocked();}
function removeTag(en,panel){_pushUndo();if(panel==='negative')S.negTags=S.negTags.filter(function(t){return t.en!==en;});else S.posTags=S.posTags.filter(function(t){return t.en!==en;});refreshPanel(panel);updatePreview();if(!S.isSearching)renderGrid();saveLocked();}
function updateWeight(en,w,panel){_pushUndo();var a=panel==='negative'?S.negTags:S.posTags;for(var i=0;i<a.length;i++)if(a[i].en===en){a[i].weight=w;break;}updatePreview();saveLocked();}
function clearAll(){_pushUndo();S.posTags=[];S.negTags=[];refreshPanel('positive');refreshPanel('negative');updatePreview();if(!S.isSearching)renderGrid();toast('已清空全部标签');saveLocked();}
function getSorted(panel){var a=panel==='negative'?S.negTags:S.posTags;var as=panel==='negative'?S.autoSortNeg:S.autoSortPos;var cp=a.slice();if(as)cp.sort(_naturalLanguageSort);return cp;}
// 自然语言排序：按分类语义优先级排列，使提示词读起来通顺
var _NL_ORDER={'艺术风格':1,'画质与渲染':3,'人物主体':4,'动作姿态':5,'发型与发色':6,'五官与表情':7,'服装与配饰':8,'场景与背景':9,'物品与道具':10,'动植物与自然':11,'构图与视角':12,'色彩与氛围':13,'负面提示词':91};
// NSFW子类→语义对应位置：亲密互动→动作后，神态暗示→表情后，暴露程度→服装后，暧昧氛围→场景后，氛围暗示→色调前
var _NL_NSFW_MAP={'亲密互动':5.5,'神态暗示':7.5,'暴露程度':8.5,'暧昧氛围':9.5,'氛围暗示':12.5};
function _naturalLanguageSort(a,b){
  var ns=_NL_ORDER;
  var oa=ns[a.category];if(oa===undefined)oa=90;
  var ob=ns[b.category];if(ob===undefined)ob=90;
  // NSFW开启时按子类语义位置分散插入
  if(S.allowNsfw){
    if(a.category==='NSFW')oa=_NL_NSFW_MAP[a.subcategory]||90;
    if(b.category==='NSFW')ob=_NL_NSFW_MAP[b.subcategory]||90;
  }else{
    if(a.category==='NSFW')oa=92;if(b.category==='NSFW')ob=92;
  }
  if(oa!==ob)return oa-ob;
  // 同分类内部按子分类名排序保持稳定
  var sa=a.subcategory||'';var sb=b.subcategory||'';
  if(sa!==sb)return sa<sb?-1:1;
  return 0;
}
function _applySpaceMode(txt){if(S.spaceMode===1)return txt.replace(/ /g,'_');if(S.spaceMode===2)return txt.replace(/_/g,' ');return txt;}
function genPrompt(tags,fmt){fmt=fmt||el('export-format').value;var p=[];for(var i=0;i<tags.length;i++){var t=tags[i];if(Math.abs(t.weight-1.0)<0.01){if(S.useWeights)p.push('('+_applySpaceMode(t.en)+':1.0)');else p.push(_applySpaceMode(t.en));}else{if(fmt==='novelai'){if(t.weight>1.0){var n=Math.min(Math.round((t.weight-1.0)*10),5);var b='';for(var j=0;j<n;j++)b+='{';var eb='';for(var j=0;j<n;j++)eb+='}';p.push(b+_applySpaceMode(t.en)+eb);}else{var n=Math.min(Math.round((1.0-t.weight)*10),5);var br='';for(var j=0;j<n;j++)br+='[';var ebr='';for(var j=0;j<n;j++)ebr+=']';p.push(br+_applySpaceMode(t.en)+ebr);}}else{if(t.weight>1.0)p.push('('+_applySpaceMode(t.en)+':'+t.weight.toFixed(1)+')');else p.push('['+_applySpaceMode(t.en)+':'+t.weight.toFixed(1)+']');}}}return p.join(', ');}
function genPromptCN(tags){var p=[];for(var i=0;i<tags.length;i++){var t=tags[i];var zh=t.zh||t.en;if(Math.abs(t.weight-1.0)<0.01){if(S.useWeights)p.push('('+zh+':1.0)');else p.push(zh);}else{if(t.weight>1.0)p.push('('+zh+':'+t.weight.toFixed(1)+')');else p.push('['+zh+':'+t.weight.toFixed(1)+']');}}return p.join(', ');}
function _buildRawPrompt(){var pos=getSorted('positive');var neg=getSorted('negative');var parts=[];if(S.useQuality&&pos.length>0)parts.push(QW.join(', '));if(pos.length>0)parts.push(genPrompt(pos));var txt=parts.join(', ');if(neg.length>0)txt+='\n--neg '+genPrompt(neg);return txt;}
function updatePreview(){var txt=_buildRawPrompt();if(S.template){txt=S.template.replace(/{tags}/g,txt);}el('prompt-output').value=txt;}
function refreshPanel(panel){var a=panel==='negative'?S.negTags:S.posTags;var ct=el('selected-tags-'+panel);var cnt=el(panel+'-count');if(!ct||!cnt)return;var sorted=getSorted(panel);var as=panel==='negative'?S.autoSortNeg:S.autoSortPos;cnt.textContent='已选 '+a.length+' 个';if(sorted.length===0){ct.innerHTML='<div class=empty-hint>点击左侧标签添加到此处</div>';return;}
var groups={};for(var i=0;i<sorted.length;i++){var t=sorted[i];var cat=t.category||'未分类';if(!groups[cat])groups[cat]=[];groups[cat].push(t);}
var html='';var gnames=Object.keys(groups);
for(var gi=0;gi<gnames.length;gi++){var gn=gnames[gi];var gtags=groups[gn];html+='<div class=cat-group><div class=cat-group-header><span class=cat-dot></span>'+esc(gn)+' ('+gtags.length+')</div>';
for(var ti=0;ti<gtags.length;ti++){var t=gtags[ti];html+='<div class=tag-row data-en="'+esc(t.en)+'" data-panel="'+panel+'">';
if(!as)html+='<span class=drag-handle draggable=true data-en="'+esc(t.en)+'" data-panel="'+panel+'" title=拖拽排序>☰</span>';
html+='<span class=tag-info><span class=zh>'+esc(t.zh||t.en)+'</span><span class=en>'+esc(t.en)+' ('+esc(t.category||'')+')</span></span>';
html+='<input type=range class=weight-slider min=0.5 max=2.0 step=0.1 value='+t.weight.toFixed(1)+' data-en="'+esc(t.en)+'" data-panel="'+panel+'">';
html+='<input type=number class=weight-input min=0.5 max=2.0 step=0.1 value='+t.weight.toFixed(1)+' data-en="'+esc(t.en)+'" data-panel="'+panel+'">';
html+='<button class=tag-lock'+(t.locked?' locked':'')+' data-en="'+esc(t.en)+'" data-panel="'+panel+'" title='+(t.locked?'已锁定不刷新':'点击锁定不刷新')+'>'+(t.locked?'<span class="svg-icon"><svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2" ry="2" fill="currentColor" opacity="0.2"/><path d="M7 11V7a5 5 0 0 1 10 0v4" fill="currentColor"/></svg></span>':'<span class="svg-icon"><svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg></span>')+'</button>';
html+='<button class=tag-remove data-en="'+esc(t.en)+'" data-panel="'+panel+'" title=移除>✕</button>';
html+='</div>';}html+='</div>';}
ct.innerHTML=html;
qsa('.weight-slider',ct).forEach(function(s){s.addEventListener('input',function(){var w=parseFloat(this.value);var en=this.dataset.en;var p=this.dataset.panel;updateWeight(en,w,p);var row=this.closest('.tag-row');if(row){var inp=qs('.weight-input',row);if(inp)inp.value=w.toFixed(1);}if((p==='negative'?S.autoSortNeg:S.autoSortPos))refreshPanel(p);});});
qsa('.weight-input',ct).forEach(function(inp){inp.addEventListener('change',function(){var w=parseFloat(this.value);if(isNaN(w)||w<0.5)w=0.5;if(w>2.0)w=2.0;this.value=w.toFixed(1);var en=this.dataset.en;var p=this.dataset.panel;updateWeight(en,w,p);var row=this.closest('.tag-row');if(row){var sl=qs('.weight-slider',row);if(sl)sl.value=w.toFixed(1);}if((p==='negative'?S.autoSortNeg:S.autoSortPos))refreshPanel(p);});});
qsa('.tag-remove',ct).forEach(function(b){b.addEventListener('click',function(){var en=this.dataset.en;var p=this.dataset.panel;removeTag(en,p);});});
qsa('.tag-lock',ct).forEach(function(b){b.addEventListener('click',function(){var en=this.dataset.en;var p=this.dataset.panel;var a=p==='negative'?S.negTags:S.posTags;for(var i=0;i<a.length;i++)if(a[i].en===en){a[i].locked=!a[i].locked;break;}refreshPanel(p);saveLocked();});});
if(!as)setupDrag(ct,panel);
if(_isMobile)_updateMobileSelected();if(window.i18nReWalk)i18nReWalk();}

function setupDrag(ct,panel){
qsa('.drag-handle',ct).forEach(function(h){
h.addEventListener('dragstart',function(e){e.dataTransfer.setData('text/plain',this.dataset.en+'|'+panel);e.dataTransfer.effectAllowed='move';});
});
qsa('.tag-row',ct).forEach(function(row){
row.addEventListener('dragover',function(e){e.preventDefault();this.classList.add('drag-over');e.dataTransfer.dropEffect='move';});
row.addEventListener('dragleave',function(e){this.classList.remove('drag-over');});
row.addEventListener('drop',function(e){e.preventDefault();this.classList.remove('drag-over');var d=e.dataTransfer.getData('text/plain');var ps=d.split('|');var fromEn=ps[0],fromP=ps[1];var toEn=this.dataset.en;var a=panel==='negative'?S.negTags:S.posTags;var fi=-1,ti=-1;for(var i=0;i<a.length;i++){if(a[i].en===fromEn)fi=i;if(a[i].en===toEn)ti=i;}if(fi>=0&&ti>=0&&fi!==ti){var item=a.splice(fi,1)[0];a.splice(ti,0,item);refreshPanel(panel);updatePreview();}});
});
}
function renderGrid(){if(S.isSearching)return;var grid=el('tag-grid');var title=el('browser-title');var acts=el('browser-actions');if(!S.activeSc||!S.allData){grid.innerHTML='';title.textContent='请从左侧选择一个子类别';acts.innerHTML='';return;}
var allTags=[];var cn='';var sn=S.activeSc;
for(var ci=0;ci<S.allData.categories.length;ci++){var c=S.allData.categories[ci];if(c.name===S.activeCat){cn=c.name;for(var si=0;si<c.subcategories.length;si++){if(c.subcategories[si].name===sn){allTags=c.subcategories[si].tags;break;}}break;}}
title.textContent=cn+' › '+sn+' ('+allTags.length+'个)';
acts.innerHTML='<button id=btn-sc-add-tag class=tool-btn title="'+esc(tt?tt('添加标签到当前子类别'):'添加标签到当前子类别')+'">'+esc(tt?tt('✚ 添加'):'✚ 添加')+'</button><button id=btn-sc-batch-tag class=tool-btn title="'+esc(tt?tt('批量添加标签到当前子类别'):'批量添加标签到当前子类别')+'">'+esc(tt?tt('✚ 批量添加'):'✚ 批量添加')+'</button><button id=btn-sc-card-settings class=tool-btn title="'+esc(tt?tt('卡片设置'):'卡片设置')+'">'+esc(tt?tt('⚙ 卡片'):'⚙ 卡片')+'</button><button id=btn-sc-browse-tags class=tool-btn title="'+esc(tt?tt('浏览全部标签'):'浏览全部标签')+'">'+esc(tt?tt('📋 浏览全部'):'📋 浏览全部')+'</button>';
el('btn-sc-add-tag').addEventListener('click',function(){openTagForm(cn,sn);});
el('btn-sc-batch-tag').addEventListener('click',function(){el('modal-batch-sc').style.display='';el('sc-batch-cat').textContent=cn;el('sc-batch-sc').textContent=sn;el('sc-batch-input').value='';el('sc-batch-result').textContent='';el('sc-batch-input').focus();});
el('btn-sc-card-settings').addEventListener('click',function(){el('modal-tag-card-settings').style.display='';el('tag-card-max-imgs').value=_tagMaxImgs;});
el('btn-sc-browse-tags').addEventListener('click',function(){_openTagBrowseModal(cn,sn);});
if(allTags.length===0){grid.innerHTML='<div class=empty-hint style=padding:40px;text-align:center>此子类别暂无标签<br><button id=btn-empty-add class=action-btn style=margin-top:12px>✚ 添加第一个标签</button></div>';el('btn-empty-add').addEventListener('click',function(){openTagForm(cn,sn);});return;}
var html='<div class=tag-grid>';
for(var i=0;i<allTags.length;i++){var t=allTags[i];var ip=isSelected(t.en,'positive'),in2=isSelected(t.en,'negative');var sc='';if(ip&&in2)sc=' selected both';else if(ip)sc=' selected positive';else if(in2)sc=' selected negative';var fv=S.favs[t.en]?' faved':'';
// 卡片：图片在上，文字/操作按钮在下
var _ti=_tagImgIndex&&_tagImgIndex[t.en];var _t0=null;if(_ti&&_ti.length){var _first=_ti[0];_t0=_first.localUrl||_first.url;}
var _tagEn=esc(t.en).replace(/'/g,"\\'");
    html+='<div class=tag-chip'+sc+' data-en="'+esc(t.en)+'" data-zh="'+esc(t.zh||'')+'" title="'+esc(t.en+(t.zh?' - '+t.zh:''))+'">'+
    '<div class=tag-card-img>'+
    (_t0?'<img src="'+esc(_t0)+'" onclick="event.stopPropagation();_openImgPreview(\''+esc(_t0.replace(/'/g,"\\'"))+'\')" onerror="_tagCardImgError(this,\''+_tagEn+'\')">'
    :'<div class=tag-card-placeholder>'+esc((t.zh||t.en).charAt(0))+'</div>')+
    '<button class=tag-view-btn title="查看该标签的所有关联图片" onclick="event.stopPropagation();_openTagGallery(\''+_tagEn+'\')">🔍</button>'+
    '</div>'+
    '<div class=tag-card-body>'+
    '<span class=tag-zh>'+esc(t.zh||t.en)+'</span>'+
    '<span class=tag-star'+fv+' data-en="'+esc(t.en)+'">⭐</span>'+
    '<span class=tag-edit-icon data-en="'+esc(t.en)+'" data-zh="'+esc(t.zh||'')+'" data-cat="'+esc(cn)+'" data-sc="'+esc(sn)+'" title=编辑>✎</span>'+
    '<span class=tag-del-icon data-en="'+esc(t.en)+'" data-cat="'+esc(cn)+'" data-sc="'+esc(sn)+'" title=删除标签(需连点2次)>🗑</span>'+
    '</div></div>';}
    html+='</div>';grid.innerHTML=html;
qsa('.tag-chip',grid).forEach(function(ch){ch.addEventListener('click',function(e){if(e.target.classList.contains('tag-star')||e.target.classList.contains('tag-edit-icon')||e.target.classList.contains('tag-del-icon'))return;var en=this.dataset.en,zh=this.dataset.zh;if(S.activeTab==='negative'){if(isSelected(en,'negative'))removeTag(en,'negative');else addTag(en,zh,'negative');}else{if(isSelected(en,'positive'))removeTag(en,'positive');else addTag(en,zh,'positive');}});});
qsa('.tag-star',grid).forEach(function(s){s.addEventListener('click',function(e){e.stopPropagation();toggleFav(this.dataset.en);});});
qsa('.tag-edit-icon',grid).forEach(function(ic){ic.addEventListener('click',function(e){e.stopPropagation();openTagFormEdit(this.dataset.cat,this.dataset.sc,this.dataset.en,this.dataset.zh);});});
qsa('.tag-del-icon',grid).forEach(function(di){di.addEventListener('click',function(e){e.stopPropagation();delTagClick(this);});});
if(_isMobile)_updateMobileSelected();if(window.i18nReWalk)i18nReWalk();}

function renderTree(){if(!S.allData)return;var tree=el('category-tree');var html='';
for(var i=0;i<S.allData.categories.length;i++){var c=S.allData.categories[i];if(S.hidden.categories[c.name])continue;var oc=S.activeCat===c.name?' open':'';html+='<div class=category-item><div class=cat-header data-cat='+esc(c.name)+'>';
html+='<span class=arrow'+oc+'>▶</span><span class=cat-name>'+esc(c.name)+'</span><span class=cat-badge>'+c.subcategories.length+'</span>';
html+='<input type=number class=cat-limit min=0 max=99 value='+((S.catLimits[c.name]!==undefined&&S.catLimits[c.name]!==null)?S.catLimits[c.name]:3)+' data-cat='+esc(c.name)+' title=随机上限(0=不取)>';
var cm=S.catModes[c.name]==='cat'?'cat':'sc';html+='<button class=cat-mode-btn data-cat='+esc(c.name)+' title='+(cm==='cat'?'按分类随机':'按子类随机')+'>'+(cm==='cat'?'<span class="svg-icon"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg></span> 分类':'<span class="svg-icon"><svg viewBox="0 0 24 24"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg></span> 子类')+'</button>';
html+='<button class=cat-add-sc data-cat='+esc(c.name)+' title=添加子类别>✚</button><button class=cat-del title=删除分类(需连点6次) data-cat='+esc(c.name)+'>🗑</button></div>';
html+='<div class=subcat-list'+oc+'>';
for(var j=0;j<c.subcategories.length;j++){var sc=c.subcategories[j];var scKey=c.name+'|'+sc.name;if(S.hidden.subcategories[scKey])continue;var ac=S.activeSc===sc.name&&S.activeCat===c.name?' active':'';var sv=(S.scLimits[scKey]!==undefined&&S.scLimits[scKey]!==null)?S.scLimits[scKey]:1;
html+='<div class=subcat-item'+ac+' data-cat='+esc(c.name)+' data-sc='+esc(sc.name)+'><span class=sc-name>'+esc(sc.name)+' ('+sc.tags.length+')</span><input type=number class=sc-limit min=0 max=99 value='+sv+' data-sckey='+esc(scKey)+' title=随机上限(0=不取)><button class=sc-del title=删除子类别(需连点6次) data-sckey='+esc(scKey)+' data-cat='+esc(c.name)+' data-sc='+esc(sc.name)+'>🗑</button></div>';}
html+='</div></div>';}
tree.innerHTML=html;
// 恢复展开的分类
if(S._expandedCats&&S._expandedCats.length){
  var cats=S._expandedCats;
  qsa('.cat-header',tree).forEach(function(h){var cn=h.dataset.cat;if(cats.indexOf(cn)>=0){var item=h.parentElement;var a=qs('.arrow',h);var l=qs('.subcat-list',item);l.classList.add('open');a.classList.add('open');}});
}
qsa('.cat-header',tree).forEach(function(h){h.addEventListener('click',function(e){if(e.target.classList.contains('cat-add-sc')||e.target.classList.contains('cat-limit')||e.target.classList.contains('cat-del')||e.target.classList.contains('cat-mode-btn'))return;var item=this.parentElement;var a=qs('.arrow',this);var l=qs('.subcat-list',item);var io=l.classList.contains('open');if(io){l.classList.remove('open');a.classList.remove('open');}else{l.classList.add('open');a.classList.add('open');}
// 记住展开状态
S._expandedCats=[];qsa('.subcat-list.open',tree).forEach(function(sl){var h=sl.parentElement.querySelector('.cat-header');if(h)S._expandedCats.push(h.dataset.cat);});saveState();});});
qsa('.cat-add-sc',tree).forEach(function(b){b.addEventListener('click',function(e){e.stopPropagation();openNewSc(this.dataset.cat);});});
qsa('.cat-limit',tree).forEach(function(inp){inp.addEventListener('change',function(){var v=parseInt(this.value);if(isNaN(v)||v<0)v=0;if(v>99)v=99;this.value=v;S.catLimits[this.dataset.cat]=v;saveCatLimits();});});
qsa('.sc-limit',tree).forEach(function(inp){inp.addEventListener('change',function(){var v=parseInt(this.value);if(isNaN(v)||v<0)v=0;if(v>99)v=99;this.value=v;S.scLimits[this.dataset.sckey]=v;saveScLimits();});});
qsa('.subcat-item',tree).forEach(function(it){it.addEventListener('click',function(e){if(e.target.classList.contains('sc-limit')||e.target.classList.contains('sc-del'))return;S.isSearching=false;S.activeCat=this.dataset.cat;S.activeSc=this.dataset.sc;el('search-input').value='';el('btn-search-clear').style.display='none';el('search-results-info').style.display='none';qsa('.subcat-item',tree).forEach(function(s){s.classList.remove('active');});this.classList.add('active');renderGrid();});});
if(!tree._delBound){tree._delBound=true;tree.addEventListener('click',function(e){var t=e.target;if(t.classList.contains('cat-del')){e.stopPropagation();delBtnClick(t,'cat');}else if(t.classList.contains('sc-del')){e.stopPropagation();delBtnClick(t,'sc');}else if(t.classList.contains('cat-mode-btn')){e.stopPropagation();var cat=t.dataset.cat;S.catModes[cat]=S.catModes[cat]==='cat'?'sc':'cat';saveCatModes();loadAllData();}});}}

function doSearch(q){if(q.length<1){clearSearch();return;}api('/api/search?q='+encodeURIComponent(q)+'&mode='+S.tagMode).then(function(rs){S.isSearching=true;var grid=el('tag-grid');var title=el('browser-title');var info=el('search-results-info');el('browser-actions').innerHTML='';var tc=0;for(var i=0;i<rs.length;i++)tc+=rs[i].tags.length;title.textContent='搜索: '+q;info.style.display='block';info.innerHTML='找到 <b>'+tc+'</b> 个标签，分布在 <b>'+rs.length+'</b> 个子类别';if(rs.length===0){grid.innerHTML='<div class=empty-hint style=padding:40px;text-align:center>未找到相关标签</div>';return;}
var html='';for(var i=0;i<rs.length;i++){var r=rs[i];html+='<div class=search-result-group><h3>'+esc(r.category)+' › '+esc(r.subcategory)+'</h3><div class=tag-grid>';
for(var j=0;j<r.tags.length;j++){var t=r.tags[j];var ip=isSelected(t.en,'positive'),in2=isSelected(t.en,'negative');var sc='';if(ip&&in2)sc=' selected both';else if(ip)sc=' selected positive';else if(in2)sc=' selected negative';var fv=S.favs[t.en]?' faved':'';
var _tgEn=esc(t.en).replace(/'/g,"\\'");
html+='<div class=tag-chip'+sc+' data-en="'+esc(t.en)+'" data-zh="'+esc(t.zh||'')+'" title="'+esc(t.en+(t.zh?' - '+t.zh:''))+'"><div class=tag-card-img><div class=tag-card-placeholder>'+esc((t.zh||t.en).charAt(0))+'</div><button class=tag-view-btn title="查看该标签的所有关联图片" onclick="event.stopPropagation();_openTagGallery(\''+_tgEn+'\')">🔍</button></div><div class=tag-card-body><span class=tag-zh>'+esc(t.zh||t.en)+'</span><span class=tag-star'+fv+' data-en="'+esc(t.en)+'">⭐</span></div></div>';}
html+='</div></div>';}
grid.innerHTML=html;
qsa('.tag-chip',grid).forEach(function(ch){ch.addEventListener('click',function(e){if(e.target.classList.contains('tag-star'))return;var en=this.dataset.en,zh=this.dataset.zh;if(S.activeTab==='negative'){if(isSelected(en,'negative'))removeTag(en,'negative');else addTag(en,zh,'negative');}else{if(isSelected(en,'positive'))removeTag(en,'positive');else addTag(en,zh,'positive');}doSearch(q);});});
qsa('.tag-star',grid).forEach(function(s){s.addEventListener('click',function(e){e.stopPropagation();toggleFav(this.dataset.en);doSearch(q);});});
if(window.i18nReWalk)i18nReWalk();});}
function clearSearch(){S.isSearching=false;el('search-results-info').style.display='none';if(S.activeSc)renderGrid();else{el('tag-grid').innerHTML='';el('browser-title').textContent='请从左侧选择一个子类别';}if(window.i18nReWalk)i18nReWalk();}
function renderFavs(){var list=el('favorites-list');var count=Object.keys(S.favs).length;el('fav-count').textContent=count>0?'('+count+')':'';el('m-fav-count').textContent=count>0?'('+count+')':'';var html='';var keys=Object.keys(S.favs);for(var i=0;i<keys.length;i++){var en=keys[i];var zh=findZh(en);var disp=zh||en;var sub=zh?en:'';html+='<div class=fav-item data-en="'+esc(en)+'" data-zh="'+esc(zh||'')+'"><span style=flex:1;min-width:0><span style=display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap>⭐ '+esc(disp)+'</span>'+(sub?'<span style=display:block;font-size:10px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:1px>'+esc(sub)+'</span>':'')+'</span><button class=fav-del data-en="'+esc(en)+'" title=取消收藏>✕</button></div>';}if(keys.length===0)html='<div style=padding:4px 14px;font-size:11px;color:var(--text-muted)>点击标签旁的 ⭐ 收藏</div>';list.innerHTML=html;qsa('.fav-item',list).forEach(function(it){it.addEventListener('click',function(e){if(e.target.classList.contains('fav-del'))return;var en=this.dataset.en,zh=this.dataset.zh;if(S.activeTab==='negative'){if(isSelected(en,'negative'))removeTag(en,'negative');else addTag(en,zh,'negative');}else{if(isSelected(en,'positive'))removeTag(en,'positive');else addTag(en,zh,'positive');}});});qsa('.fav-del',list).forEach(function(b){b.addEventListener('click',function(e){e.stopPropagation();toggleFav(this.dataset.en);});});if(window.i18nReWalk)i18nReWalk();}
function loadPresets(){api('/api/presets').then(function(d){var list=el('presets-list');var html='';for(var i=0;i<d.builtin.length;i++){var p=d.builtin[i];html+='<div class=preset-item data-preset='+esc(p.name)+' data-type=builtin><span class=preset-cat>'+esc(p.category)+'</span>'+esc(p.name)+' ('+p.tags.length+')<button class=preset-exp data-name='+esc(p.name)+' data-type=builtin title=导出>📤</button><button class=preset-del data-name='+esc(p.name)+' data-type=builtin title=删除>🗑</button></div>';}for(var i=0;i<d.user.length;i++){var p=d.user[i];html+='<div class=preset-item data-filename='+esc(p._filename)+' data-type=user><span class=preset-cat style=background:var(--accent)>我的</span>'+esc(p.name)+' ('+p.tags.length+')<button class=preset-exp data-filename='+esc(p._filename)+' data-type=user title=导出>📤</button><button class=preset-del data-filename='+esc(p._filename)+' data-type=user title=删除>🗑</button></div>';}html+='<div class=preset-item id=btn-import-preset style=color:var(--accent);cursor:pointer;justify-content:center>📥 导入预设...</div>';list.innerHTML=html;qsa('.preset-item',list).forEach(function(it){it.addEventListener('click',function(e){if(e.target.classList.contains('preset-del')||e.target.classList.contains('preset-exp'))return;if(this.dataset.type==='builtin'){var nm=this.dataset.preset;for(var i=0;i<d.builtin.length;i++)if(d.builtin[i].name===nm){applyPreset(d.builtin[i]);break;}}else{var fn=this.dataset.filename;for(var i=0;i<d.user.length;i++)if(d.user[i]._filename===fn){applyPreset(d.user[i]);break;}}});});qsa('.preset-exp',list).forEach(function(b){b.addEventListener('click',function(e){e.stopPropagation();var rn;if(this.dataset.type==='builtin')rn=this.dataset.name;else rn=this.dataset.filename;api('/api/presets/export/'+encodeURIComponent(rn)).then(function(p){if(p.error){toast(p.error);return;}var bl=new Blob([JSON.stringify(p,null,2)],{type:'application/json'});var u=URL.createObjectURL(bl);var a=document.createElement('a');a.href=u;a.download=rn+'.json';a.click();URL.revokeObjectURL(u);toast('已导出');});});});qsa('.preset-del',list).forEach(function(b){b.addEventListener('click',function(e){e.stopPropagation();if(!confirm('确定删除预设?'))return;var tp=this.dataset.type;if(tp==='builtin'){var nm=this.dataset.name;api('/api/presets/delete-builtin/'+encodeURIComponent(nm),{method:'DELETE'}).then(function(r){if(r.ok){toast('已删除');loadAllData();loadPresets();}});}else{var fn=this.dataset.filename;api('/api/presets/delete/'+encodeURIComponent(fn),{method:'DELETE'}).then(function(r){if(r.ok){toast('已删除');loadPresets();}});}});});var ib=el('btn-import-preset');if(ib)ib.addEventListener('click',function(){el('modal-import').style.display='';el('import-preset-json').value='';});});}
function applyPreset(p){S.posTags=[];S.negTags=[];var w=p.weights||{};for(var i=0;i<(p.tags||[]).length;i++){var en=p.tags[i];var zh=findZh(en);var info=findCat(en)||{};S.posTags.push({en:en,zh:zh||en,weight:w[en]||1.0,category:info.category||'',subcategory:info.subcategory||''});}var nw=p.negative_weights||{};for(var i=0;i<(p.negative_tags||[]).length;i++){var en=p.negative_tags[i];var zh=findZh(en);var info=findCat(en)||{};S.negTags.push({en:en,zh:zh||en,weight:nw[en]||1.0,category:info.category||'',subcategory:info.subcategory||''});}refreshPanel('positive');refreshPanel('negative');updatePreview();if(!S.isSearching)renderGrid();toast('已加载: '+p.name);}
function _saveGenHistory(prompt){if(!prompt||!prompt.trim())return;
  api('/api/history',{method:'POST',body:{prompt:prompt,tags:S.posTags.map(function(x){return x.en;}),negative_tags:S.negTags.map(function(x){return x.en;})}}).then(function(){loadHistory();});
}
function loadHistory(){api('/api/history').then(function(items){var html='';if(items&&items.length>0){
  html+='<div style=\"display:flex;align-items:center;gap:6px;padding:4px 14px\"><span style=\"font-size:10px;color:var(--text-muted);flex:1\">共 '+items.length+' 条</span><button class=btn-history-clear-m style=\"border:none;background:none;color:var(--text-muted);font-size:10px;cursor:pointer;padding:2px 6px\" title=\"连点5次清空全部记录\">🗑 清空</button></div>';
  for(var i=0;i<Math.min(items.length,50);i++){var h=items[i];var raw=h.prompt||'';var p=raw.length>60?raw.substring(0,60)+'...':raw;html+='<div class=history-item data-id='+esc(h._filename)+' title='+esc(h.created)+'><span style=flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px>'+esc(p)+'</span><button class=hist-del-btn data-id='+esc(h._filename)+' style=\"border:none;background:none;color:var(--text-muted);cursor:pointer;font-size:12px;padding:2px 4px\">✕</button></div>';}
}else{html='<div style=padding:6px 14px;font-size:11px;color:var(--text-muted)>暂无生图记录</div>';}
// 桌面端侧栏
var list=el('history-list');if(list){list.innerHTML=html;}
// 移动端抽屉
var mlist=el('m-history-content');if(mlist){mlist.innerHTML=html;}
// 绑定事件（桌面 + 移动）
_attachHistoryEvents();
});}
function _attachHistoryEvents(){
  // 5次点击清空 — 桌面端和移动端
  qsa('.btn-history-clear-m').forEach(function(clearBtn){
    if(clearBtn._attached)return;clearBtn._attached=true;
    clearBtn._clicks=0;clearBtn.addEventListener('click',function(){clearBtn._clicks++;var left=5-clearBtn._clicks;if(left<=0){api('/api/history/clear',{method:'DELETE'}).then(function(){loadHistory();toast('已清空所有生图记录');});}else{clearBtn.textContent='再点'+left+'次';clearBtn.style.color='var(--danger)';setTimeout(function(){clearBtn._clicks=Math.max(0,clearBtn._clicks-1);var l=5-clearBtn._clicks;clearBtn.textContent=l>=5?'🗑 清空':'再点'+l+'次';if(l>=5)clearBtn.style.color='';},3000);}});
  });
  // 点击历史条目复制提示词
  qsa('.history-item').forEach(function(it){
    if(it._hAttached)return;it._hAttached=true;
    it.addEventListener('click',function(e){if(e.target.classList.contains('hist-del-btn'))return;var id=this.dataset.id;api('/api/history').then(function(items2){for(var j=0;j<items2.length;j++)if(items2[j]._filename===id){el('prompt-output').value=items2[j].prompt;copyText(items2[j].prompt);toast('已复制提示词');break;}});});
  });
  // 删除按钮
  qsa('.hist-del-btn').forEach(function(b){
    if(b._hAttached)return;b._hAttached=true;
    b.addEventListener('click',function(e){e.stopPropagation();var id=this.dataset.id;api('/api/history/'+encodeURIComponent(id),{method:'DELETE'}).then(function(){loadHistory();});});
  });
}
/* === 标签管理弹窗 === */
var tagFormCtx={};
function openTagForm(cat,sc){tagFormCtx={cat:cat,sc:sc,mode:'add'};el('tag-form-title').textContent='添加标签';el('tag-form-info').textContent=cat+' › '+sc;el('tag-form-en').value='';el('tag-form-zh').value='';el('tag-form-old-en').value='';el('modal-tag-form').style.display='';el('tag-form-en').focus();}
function openTagFormEdit(cat,sc,en,zh){tagFormCtx={cat:cat,sc:sc,mode:'edit',oldEn:en};el('tag-form-title').textContent='编辑标签';el('tag-form-info').textContent=cat+' › '+sc;el('tag-form-en').value=en;el('tag-form-zh').value=zh||'';el('tag-form-old-en').value=en;el('modal-tag-form').style.display='';}
function submitTagForm(){var en=el('tag-form-en').value.trim();var zh=el('tag-form-zh').value.trim()||en;if(!en){toast('请输入英文标签');return;}
if(tagFormCtx.mode==='add'){api('/api/custom-tags/add',{method:'POST',body:{category:tagFormCtx.cat,subcategory:tagFormCtx.sc,en:en,zh:zh}}).then(function(r){if(r.ok){toast('标签已添加');el('modal-tag-form').style.display='none';loadAllData();}else{toast(r.error||'添加失败');}});}
else{api('/api/custom-tags/edit',{method:'POST',body:{category:tagFormCtx.cat,subcategory:tagFormCtx.sc,old_en:tagFormCtx.oldEn,new_en:en,new_zh:zh}}).then(function(r){if(r.ok){toast('标签已更新');el('modal-tag-form').style.display='none';loadAllData();}else{toast(r.error||'更新失败');}});}}
function openNewCat(){el('modal-new-cat').style.display='';el('new-cat-name').value='';el('new-cat-name').focus();}
function submitNewCat(){var nm=el('new-cat-name').value.trim();if(!nm){toast('请输入名称');return;}api('/api/custom-tags/add-category',{method:'POST',body:{name:nm}}).then(function(r){if(r.ok){delete S.hidden.categories[nm];saveHidden();toast('大类已创建');el('modal-new-cat').style.display='none';loadAllData();}else{toast(r.error||'创建失败');}});}
function openNewSc(cat){el('new-sc-cat-name').textContent='大类: '+cat;el('modal-new-sc').style.display='';el('new-sc-name').value='';el('modal-new-sc').dataset.cat=cat;el('new-sc-name').focus();}
function submitNewSc(){var cat=el('modal-new-sc').dataset.cat;var nm=el('new-sc-name').value.trim();if(!nm){toast('请输入名称');return;}api('/api/custom-tags/add-subcategory',{method:'POST',body:{category:cat,subcategory:nm}}).then(function(r){if(r.ok){delete S.hidden.subcategories[cat+'|'+nm];saveHidden();toast('子类别已创建');el('modal-new-sc').style.display='none';loadAllData();}else{toast(r.error||'创建失败');}});}

function loadAllData(){api('/api/tags?mode='+S.tagMode).then(function(d){S.allData=d;renderTree();if(S.posTags.length||S.negTags.length){refreshPanel('positive');refreshPanel('negative');updatePreview();}if(window.i18nReWalk)i18nReWalk();});}
function delBtnClick(btn,type){var s=parseInt(btn.dataset.strike||'0');s++;btn.dataset.strike=s;if(s<6){var remain=6-s;btn.textContent='还需'+remain+'次';btn.style.color='var(--warning)';if(btn._delTimer)clearTimeout(btn._delTimer);btn._delTimer=setTimeout(function(){btn.dataset.strike='0';btn.textContent='🗑';btn.style.color='';},3000);}else{btn.style.color='';var afterDel=function(){loadAllData();refreshPanel('positive');refreshPanel('negative');updatePreview();};if(type==='cat'){fetch('/api/custom-tags/delete-category',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:btn.dataset.cat})}).then(function(r){return r.json();}).then(function(r){if(r.ok){S.activeCat=null;S.activeSc=null;afterDel();toast('已删除分类: '+btn.dataset.cat);}else{toast(r.error||'删除失败');}});}else{var scKey=btn.dataset.sckey;fetch('/api/custom-tags/delete-subcategory',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({category:btn.dataset.cat,subcategory:btn.dataset.sc})}).then(function(r){return r.json();}).then(function(r){if(r.ok){S.activeCat=null;S.activeSc=null;afterDel();toast('已删除子类别: '+btn.dataset.sc);}else{toast(r.error||'删除失败');}});}}}
function delTagClick(btn){var s=parseInt(btn.dataset.strike||'0');s++;btn.dataset.strike=s;if(s<2){btn.textContent='🔥';btn.style.color='var(--danger)';if(btn._delTimer)clearTimeout(btn._delTimer);btn._delTimer=setTimeout(function(){btn.dataset.strike='0';btn.textContent='🗑';btn.style.color='';},3000);}else{btn.style.color='';var en=btn.dataset.en;if(S.posTags.some(function(t){return t.en===en;}))S.posTags=S.posTags.filter(function(t){return t.en!==en;});if(S.negTags.some(function(t){return t.en===en;}))S.negTags=S.negTags.filter(function(t){return t.en!==en;});// 智能处理标签关联图片
if(_tagImgIndex[en]){var imgs=_tagImgIndex[en];for(var _i=0;_i<imgs.length;_i++){var _img=imgs[_i];if(_img.localUrl){var _usedByOther=false;for(var _oe in _tagImgIndex){if(_oe===en)continue;var _oa=_tagImgIndex[_oe];for(var _oj=0;_oj<_oa.length;_oj++){if(_oa[_oj].url===_img.url){_usedByOther=true;break;}}if(_usedByOther)break;}var _inGallery=_galleryImages&&_galleryImages.some(function(x){return x.url===_img.url;});var _inAlbum=false;for(var _ai=0;_ai<_albumData.length;_ai++){if(_albumData[_ai].images.some(function(x){return x.url===_img.url;})){_inAlbum=true;break;}}if(!_usedByOther&&!_inGallery&&!_inAlbum){var _parts=_img.localUrl.split('/');var _fn=_parts[_parts.length-1];api('/api/tag-img/delete',{method:'POST',body:{filename:_fn}});}}}delete _tagImgIndex[en];localStorage.setItem('grimoire2_tagimgs',JSON.stringify(_tagImgIndex));}fetch('/api/custom-tags/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({category:btn.dataset.cat,subcategory:btn.dataset.sc,en:en})}).then(function(r){return r.json();}).then(function(r){if(r.ok){loadAllData();refreshPanel('positive');refreshPanel('negative');updatePreview();toast('已删除标签: '+en);}else{toast('删除失败: '+(r.error||'未知错误'));}});}}

function loadTagMode(){try{var v=localStorage.getItem('grimoire2_tagMode');S.tagMode=v||'phrase';}catch(e){S.tagMode='phrase';}}
function saveTagMode(){localStorage.setItem('grimoire2_tagMode',S.tagMode);_syncSave({tagMode:1});}
function saveState(){var d={mobileTab:(function(){var a=document.querySelector('#m-tabbar .m-tab.active');return a?a.dataset.view:'browser';})(),useQuality:S.useQuality,useWeights:S.useWeights,expandedCats:S._expandedCats||[],autoSortPos:S.autoSortPos,autoSortNeg:S.autoSortNeg};localStorage.setItem('grimoire2_state',JSON.stringify(d));}
function loadState(){try{var d=JSON.parse(localStorage.getItem('grimoire2_state')||'null');if(d){S._expandedCats=d.expandedCats||[];if(d.mobileTab)S._restoreTab=d.mobileTab;if(d.useQuality!==undefined)S.useQuality=d.useQuality;if(d.useWeights!==undefined)S.useWeights=d.useWeights;if(d.autoSortPos!==undefined){S.autoSortPos=d.autoSortPos;if(el('auto-sort-positive'))el('auto-sort-positive').checked=S.autoSortPos;}if(d.autoSortNeg!==undefined)S.autoSortNeg=d.autoSortNeg;}}catch(e){}}
// 服务端同步
var _syncDirty={};var _syncTimer=null;
function _syncSave(keys){
  if(!keys){_syncFlush();return;}
  for(var k in keys)_syncDirty[k]=1;
  if(_syncTimer)clearTimeout(_syncTimer);
  _syncTimer=setTimeout(_syncFlush,500);
}
function _syncFlush(){
  _syncTimer=null;
  var keys=Object.keys(_syncDirty);
  if(!keys.length){
    // 全量同步
    var d={};
    try{var favs=S.favs;if(Object.keys(favs).length)d.favs=favs;}catch(e){}
    try{var cl=S.catLimits;if(Object.keys(cl).length)d.catLimits=cl;}catch(e){}
    try{var sl=S.scLimits;if(Object.keys(sl).length)d.scLimits=sl;}catch(e){}
    try{var cm=S.catModes;if(Object.keys(cm).length)d.catModes=cm;}catch(e){}
    d.allowNsfw=S.allowNsfw;d.randWeight=S.randWeight;d.spaceMode=S.spaceMode;d.tagMode=S.tagMode;
    try{var tl=JSON.parse(localStorage.getItem('grimoire2_templates')||'[]');if(tl.length)d.templates=tl;}catch(e){}
    try{if(Object.keys(S.wfSettings||{}).length)d.wfSettings=S.wfSettings;}catch(e){}
    try{if(Object.keys(S.clipMaps||{}).length)d.clipMaps=S.clipMaps;}catch(e){}
    try{var ms=JSON.parse(localStorage.getItem('grimoire2_modelsel')||'{}');if(Object.keys(ms).length)d.modelSel=ms;}catch(e){}
    try{if(S.llmHistory&&S.llmHistory.length)d.llmHist=S.llmHistory;}catch(e){}
    try{if(_galleryImages.length)d.gallery=_galleryImages;}catch(e){}
    try{var nt=JSON.parse(localStorage.getItem('grimoire2_negtpl_list')||'[]');if(nt.length)d.negtpl_list=nt;}catch(e){}
    try{var np=JSON.parse(localStorage.getItem('grimoire2_negtpl')||'{}');if(Object.keys(np).length)d.negtpl=np;}catch(e){}
    try{var _li=S.loadImage.filter(function(x){return x.node_id&&x.filename;});if(_li.length)d.loadImg=S.loadImage;}catch(e){}
    try{var rp=JSON.parse(localStorage.getItem('grimoire2_randprof')||'[]');if(rp.length)d.randprof=rp;}catch(e){}
    try{var ui=JSON.parse(localStorage.getItem('grimoire2_ui')||'{}');if(Object.keys(ui).length)d.uiSettings=ui;}catch(e){}
    try{var ad=JSON.parse(localStorage.getItem('grimoire2_albums')||'[]');if(ad.length)d.albums={data:ad,activeId:localStorage.getItem('grimoire2_active_album')||'default'};}catch(e){}
    try{var lk=JSON.parse(localStorage.getItem('grimoire2_locked')||'{}');if(Object.keys(lk).length)d.locked=lk;}catch(e){}
    try{if(Object.keys(S.hidden||{}).length)d.hidden=S.hidden;}catch(e){}
    if(Object.keys(d).length)api('/api/user/sync',{method:'POST',body:d});
    return;
  }
  _syncDirty={};
  var keysObj={};keys.forEach(function(k){keysObj[k]=1;});
  var d={};
  function add(k,v){if(keysObj[k]){if(typeof v==='object'&&v!==null){if(Array.isArray(v)){if(v.length)d[k]=v;}else{if(Object.keys(v).length)d[k]=v;}}else if(v!==undefined&&v!==null&&v!==''){d[k]=v;}}}
  add('favs',S.favs);add('catLimits',S.catLimits);add('scLimits',S.scLimits);
  add('catModes',S.catModes);add('allowNsfw',S.allowNsfw);add('randWeight',S.randWeight);
  add('spaceMode',S.spaceMode);add('tagMode',S.tagMode);
  try{var tl=JSON.parse(localStorage.getItem('grimoire2_templates')||'[]');add('templates',tl);}catch(e){}
  add('wfSettings',S.wfSettings||{});add('clipMaps',S.clipMaps||{});
  try{add('modelSel',JSON.parse(localStorage.getItem('grimoire2_modelsel')||'{}'));}catch(e){}
  add('llmHist',S.llmHistory||[]);add('gallery',_galleryImages);
  try{add('negtpl_list',JSON.parse(localStorage.getItem('grimoire2_negtpl_list')||'[]'));}catch(e){}
  try{add('negtpl',JSON.parse(localStorage.getItem('grimoire2_negtpl')||'{}'));}catch(e){}
  add('loadImg',S.loadImage||[]);
  try{add('randprof',JSON.parse(localStorage.getItem('grimoire2_randprof')||'[]'));}catch(e){}
  try{add('uiSettings',JSON.parse(localStorage.getItem('grimoire2_ui')||'{}'));}catch(e){}
  try{add('albums',{data:JSON.parse(localStorage.getItem('grimoire2_albums')||'[]'),activeId:localStorage.getItem('grimoire2_active_album')||'default'});}catch(e){}
  try{add('locked',JSON.parse(localStorage.getItem('grimoire2_locked')||'{}'));}catch(e){}
  add('hidden',S.hidden||{});
  if(Object.keys(d).length)api('/api/user/sync',{method:'POST',body:d});
}
function _syncLoad(cb){
  api('/api/user/sync').then(function(d){
    if(!d)return cb&&cb();
    if(d.favs){S.favs=Object.assign(S.favs||{},d.favs);saveFavs();}
    if(d.catLimits){S.catLimits=Object.assign(S.catLimits||{},d.catLimits);saveCatLimits();}
    if(d.scLimits){S.scLimits=Object.assign(S.scLimits||{},d.scLimits);saveScLimits();}
    if(d.catModes){S.catModes=Object.assign(S.catModes||{},d.catModes);saveCatModes();}
    if(d.allowNsfw!==undefined){S.allowNsfw=d.allowNsfw;saveAllowNsfw();}
    if(d.randWeight!==undefined){S.randWeight=d.randWeight;saveRandWeight();}
    if(d.spaceMode!==undefined){S.spaceMode=d.spaceMode;saveSpaceMode();}
    if(d.tagMode){S.tagMode=d.tagMode;saveTagMode();}
    if(d.templates){localStorage.setItem('grimoire2_templates',JSON.stringify(d.templates));}
    if(d.wfSettings){S.wfSettings=Object.assign(S.wfSettings||{},d.wfSettings);_saveWfSettings();}
    if(d.clipMaps){S.clipMaps=Object.assign(S.clipMaps||{},d.clipMaps);_saveClipMaps();}
    if(d.modelSel){localStorage.setItem('grimoire2_modelsel',JSON.stringify(d.modelSel));}
    if(d.llmHist&&d.llmHist.length){S.llmHistory=d.llmHist;saveLlmHistory();}
    if(d.negtpl_list&&d.negtpl_list.length){localStorage.setItem('grimoire2_negtpl_list',JSON.stringify(d.negtpl_list));}
    if(d.negtpl){localStorage.setItem('grimoire2_negtpl',JSON.stringify(d.negtpl));S.negTemplate=d.negtpl.text||'';S.negTemplateAuto=d.negtpl.auto||false;el('neg-template-input').value=S.negTemplate;el('neg-template-auto').checked=S.negTemplateAuto;}
    if(d.loadImg){if(Array.isArray(d.loadImg)){S.loadImage=d.loadImg;localStorage.setItem('grimoire2_loadimg',JSON.stringify(d.loadImg));}else if(d.loadImg.node_id){var _old=d.loadImg;S.loadImage=[{node_id:_old.node_id,filename:_old.filename},{node_id:null,filename:null},{node_id:null,filename:null}];localStorage.setItem('grimoire2_loadimg',JSON.stringify(S.loadImage));}}
    if(d.randprof&&d.randprof.length){localStorage.setItem('grimoire2_randprof',JSON.stringify(d.randprof));}
    if(d.uiSettings){localStorage.setItem('grimoire2_ui',JSON.stringify(d.uiSettings));loadUiSettings();}
    if(d.albums){localStorage.setItem('grimoire2_albums',JSON.stringify(d.albums.data));localStorage.setItem('grimoire2_active_album',d.albums.activeId||'default');_loadAlbums();_refreshGalleryHearts();}
    if(d.locked){localStorage.setItem('grimoire2_locked',JSON.stringify(d.locked));}
    if(d.hidden){S.hidden=Object.assign(S.hidden||{},d.hidden);saveHidden();}
    if(d.gallery&&d.gallery.length){
      var merged={};
      for(var i=0;i<d.gallery.length;i++){merged[d.gallery[i].url]=d.gallery[i];}
      for(var i=0;i<_galleryImages.length;i++){merged[_galleryImages[i].url]=_galleryImages[i];}
      _galleryImages=Object.values(merged);
      localStorage.setItem('grimoire2_gallery',JSON.stringify(_galleryImages));
    }
    // 只要 gallery 或 albums 有变化就重新渲染
    if(_galleryImages.length)_galleryReRender();
    cb&&cb();
  });
}

function init(){
loadFavs();loadCatLimits();loadScLimits();loadCatModes();loadHidden();loadAllowNsfw();loadRandWeight();loadSpaceMode();loadTagMode();loadState();loadLocked();loadUiSettings();loadAllData();loadPresets();loadHistory();renderFavs();_loadAlbums();_loadGallery();_bindBrowseModal();
// 侧边栏拖拽调整宽度
var _sidebarResize=function(){var bar=document.getElementById('sidebar-resize');var side=document.getElementById('sidebar');if(!bar||!side)return;var saved=localStorage.getItem('grimoire2_sidebar_w');if(saved){side.style.setProperty('--sidebar-w',saved+'px');}bar.addEventListener('mousedown',function(e){e.preventDefault();bar.classList.add('active');var startX=e.clientX;var startW=side.offsetWidth;function onMove(ev){var w=Math.max(200,Math.min(500,startW+ev.clientX-startX));side.style.setProperty('--sidebar-w',w+'px');}function onUp(){bar.classList.remove('active');localStorage.setItem('grimoire2_sidebar_w',side.offsetWidth);document.removeEventListener('mousemove',onMove);document.removeEventListener('mouseup',onUp);}document.addEventListener('mousemove',onMove);document.addEventListener('mouseup',onUp);});}();
// 从服务端拉取同步数据
_syncLoad(function(){
  var nsfwBtn=el('btn-nsfw');if(S.allowNsfw)nsfwBtn.classList.add('active');else nsfwBtn.classList.remove('active');
  var rwBtn=el('btn-rand-weight');if(S.randWeight)rwBtn.classList.add('active');else rwBtn.classList.remove('active');
  var tmBtn=el('btn-tag-mode');tmBtn.textContent=S.tagMode==='single'?'📋 短语标签':'🏷 单一标签';if(S.tagMode==='single')tmBtn.classList.add('active');else tmBtn.classList.remove('active');
  var qBtn=el('btn-quality');if(S.useQuality)qBtn.classList.add('active');else qBtn.classList.remove('active');
  var wBtn=el('btn-weights');if(S.useWeights)wBtn.classList.add('active');else wBtn.classList.remove('active');
  updatePreview();
  // 首次推送本地数据到服务器（确保收藏等已有数据同步）
  _syncSave();
});
var _searchTimer;el('search-input').addEventListener('input',function(){var q=this.value.trim();var b=el('btn-search-clear');if(q){b.style.display='block';clearTimeout(_searchTimer);_searchTimer=setTimeout(function(){doSearch(q);},300);}else{b.style.display='none';clearTimeout(_searchTimer);clearSearch();}});
el('btn-search-clear').addEventListener('click',function(){el('search-input').value='';this.style.display='none';clearSearch();});
el('fav-toggle').addEventListener('click',function(){var l=el('favorites-list');l.style.display=l.style.display==='none'?'':'none';});
el('auto-sort-positive').addEventListener('change',function(){S.autoSortPos=this.checked;refreshPanel('positive');updatePreview();saveState();});
el('export-format').addEventListener('change',updatePreview);
el('btn-quality').addEventListener('click',function(){S.useQuality=!S.useQuality;if(S.useQuality)this.classList.add('active');else this.classList.remove('active');updatePreview();saveState();});
el('btn-weights').addEventListener('click',function(){S.useWeights=!S.useWeights;if(S.useWeights)this.classList.add('active');else this.classList.remove('active');updatePreview();saveState();});
el('btn-nsfw').addEventListener('click',function(){S.allowNsfw=!S.allowNsfw;if(S.allowNsfw)this.classList.add('active');else this.classList.remove('active');saveAllowNsfw();refreshPanel('positive');refreshPanel('negative');updatePreview();});
el('btn-tag-mode').addEventListener('click',function(){S.tagMode=S.tagMode==='single'?'phrase':'single';this.textContent=S.tagMode==='single'?'📋 短语标签':'🏷 单一标签';this.classList.toggle('active',S.tagMode==='single');saveTagMode();S.activeCat=null;S.activeSc=null;el('tag-grid').innerHTML='';el('browser-title').textContent='请从左侧选择一个子类别';el('search-input').value='';el('btn-search-clear').style.display='none';el('search-results-info').style.display='none';S.isSearching=false;loadAllData();});
var _smLbl=['关闭','空格→_','_→空格'];var _smBtn=el('btn-space-mode');_smBtn.textContent='🔄 '+_smLbl[S.spaceMode];_smBtn.classList.toggle('active',S.spaceMode>0);
el('btn-space-mode').addEventListener('click',function(){S.spaceMode=(S.spaceMode+1)%3;this.textContent='🔄 '+_smLbl[S.spaceMode];this.classList.toggle('active',S.spaceMode>0);saveSpaceMode();updatePreview();});
el('btn-copy').addEventListener('click',function(){var t=el('prompt-output').value;if(!t.trim()){toast('没有可复制的内容');return;}copyText(t);toast('已复制英文提示词!');});
el('btn-copy-cn').addEventListener('click',function(){var pos=getSorted('positive');var neg=getSorted('negative');var parts=[];if(pos.length>0)parts.push(genPromptCN(pos));if(neg.length>0)parts.push('--neg '+genPromptCN(neg));var t=parts.join(', ');if(!t.trim()){toast('没有可复制的内容');return;}copyText(t);toast('已复制中文提示词!');});
el('btn-clear').addEventListener('click',clearAll);
// 检查更新
var CURRENT_VERSION='1.1.0';
var _updateInfo=null;
var _updateURLs=['https://cdn.jsdelivr.net/gh/YUXIANSHENG777/comfyui-super-grimoire@main/static/app.js','https://api.github.com/repos/YUXIANSHENG777/comfyui-super-grimoire/releases/latest','https://api.github.com/repos/YUXIANSHENG777/comfyui-super-grimoire/git/refs/tags','https://ghproxy.com/https://api.github.com/repos/YUXIANSHENG777/comfyui-super-grimoire/releases/latest'];

function _checkUpdate(silent){
  _tryUpdateCheck(0,silent);
}
function _verGt(a,b){
  var pa=a.split('.').map(Number),pb=b.split('.').map(Number);
  for(var i=0;i<Math.max(pa.length,pb.length);i++){var va=pa[i]||0,vb=pb[i]||0;if(va>vb)return true;if(va<vb)return false;}
  return false;
}
function _tryUpdateCheck(idx,silent){
  if(idx>=_updateURLs.length){if(!silent)toast('❌ 检查失败，可手动访问 github.com/YUXIANSHENG777/comfyui-super-grimoire/releases');return;}
  var url=_updateURLs[idx];
  var isJsDelivr=url.indexOf('jsdelivr')>=0;
  var isTags=url.indexOf('git/refs/tags')>=0;
  fetch(url).then(function(r){
    if(isJsDelivr)return r.text();else return r.json();
  }).then(function(data){
    var latest='';
    if(isJsDelivr){
      var m=data.match(/CURRENT_VERSION='([\d.]+)'/);
      if(m)latest=m[1];
    }else if(isTags&&Array.isArray(data)&&data.length){
      for(var ti=data.length-1;ti>=0;ti--){
        var ref=data[ti].ref||'';
        var tag=ref.replace('refs/tags/','').replace(/^v/,'');
        if(tag&&/^\d/.test(tag)){latest=tag;break;}
      }
    }else if(data&&data.tag_name){
      latest=data.tag_name.replace('v','');
    }
    if(latest){
      if(_verGt(latest,CURRENT_VERSION)){
        _updateInfo={version:'v'+latest,url:'https://github.com/YUXIANSHENG777/comfyui-super-grimoire/archive/refs/heads/main.zip'};
        el('update-version-info').innerHTML='最新 <b>v'+latest+'</b>，当前 v'+CURRENT_VERSION;
        el('modal-update').style.display='';
        el('btn-update-install').style.display='';el('btn-update-ignore').style.display='';el('btn-update-restart').style.display='none';
        el('update-progress').style.display='none';el('update-changelog').style.display='none';
        api('/api/update/changelog').then(function(d){if(d&&d.ok&&d.html){el('update-changelog').innerHTML=d.html.replace(/##/g,'▎');el('update-changelog').style.display='';}});
      }else if(!silent){
        toast('✅ 已是最新版本 '+CURRENT_VERSION);
      }
    }else{_tryUpdateCheck(idx+1,silent);}
  }).catch(function(){_tryUpdateCheck(idx+1,silent);});
}

// 手动检查
el('btn-check-update').addEventListener('click',function(){
  var btn=this;btn.textContent='⏳ 检查中...';btn.disabled=true;
  var t=setTimeout(function(){btn.textContent='🔄 检查更新';btn.disabled=false;toast('❌ 检查超时');},15000);
  var idx=0,attemptM=function(){
    if(idx>=_updateURLs.length){clearTimeout(t);btn.textContent='🔄 检查更新';btn.disabled=false;toast('❌ 检查失败');return;}
    var url=_updateURLs[idx],isJs=url.indexOf('jsdelivr')>=0,isTg=url.indexOf('git/refs/tags')>=0;
    fetch(url).then(function(r){return isJs?r.text():r.json();}).then(function(data){
      clearTimeout(t);btn.textContent='🔄 检查更新';btn.disabled=false;
      var latest='';
      if(isJs){var m=data.match(/CURRENT_VERSION='([\d.]+)'/);if(m)latest=m[1];}
      else if(isTg&&Array.isArray(data)&&data.length){for(var ti=data.length-1;ti>=0;ti--){var ref=data[ti].ref||'',tag=ref.replace('refs/tags/','').replace(/^v/,'');if(tag&&/^\d/.test(tag)){latest=tag;break;}}}
      else if(data&&data.tag_name)latest=data.tag_name.replace('v','');
      if(latest){
        if(_verGt(latest,CURRENT_VERSION)){
          _updateInfo={version:'v'+latest,url:'https://github.com/YUXIANSHENG777/comfyui-super-grimoire/archive/refs/heads/main.zip'};
          el('update-version-info').innerHTML='最新 <b>v'+latest+'</b>，当前 v'+CURRENT_VERSION;
          el('modal-update').style.display='';
          el('btn-update-install').style.display='';el('btn-update-ignore').style.display='';el('btn-update-restart').style.display='none';
          el('update-progress').style.display='none';el('update-changelog').style.display='none';
          api('/api/update/changelog').then(function(d){if(d&&d.ok&&d.html){el('update-changelog').innerHTML=d.html.replace(/##/g,'▎');el('update-changelog').style.display='';}});
        }else{toast('✅ 已是最新版本 v'+CURRENT_VERSION);}
      }else{idx++;attemptM();}
    }).catch(function(){idx++;attemptM();});
  };
  attemptM();
});

// 自动更新按钮
el('btn-update-install').addEventListener('click',function(){
  if(!_updateInfo)return;
  el('update-progress').style.display='block';
  el('update-status').textContent='正在下载更新包...';
  el('update-bar').style.width='20%';
  this.disabled=true;el('btn-update-ignore').disabled=true;
  api('/api/update/install',{method:'POST',body:{url:_updateInfo.url}})
    .then(function(r){
      if(r.ok){
        el('update-bar').style.width='100%';
        var msg='✅ 更新完成！请重启服务器以生效';
        if(r.warnings&&r.warnings.length){
          msg+='\n⚠ '+r.warnings.join('\n');
          el('update-status').innerHTML='✅ 更新完成！<br><span style="color:var(--warning)">⚠ 部分文件被占用，.new文件重启后生效</span><br><span style="font-size:9px">旧版已备份到 user_data/_backup</span>';
        }else{
          el('update-status').textContent=msg;
        }
        toast(msg);
        el('btn-update-install').style.display='none';el('btn-update-ignore').style.display='none';el('btn-update-restart').style.display='';
      }else{
        el('update-status').textContent='❌ 更新失败: '+(r.error||'未知');
      }
    })
    .catch(function(e){
      el('update-status').textContent='❌ 更新失败: 网络错误';
    });
});
el('btn-update-ignore').addEventListener('click',function(){el('modal-update').style.display='none';});
el('btn-update-restart').addEventListener('click',function(){location.reload();});

// ===== 防冲突规则 =====
function _openConflictRules(){
  el('modal-conflict').style.display='';
  if(!S.allData||!S.allData.categories){el('conflict-body').innerHTML='<div style=text-align:center;padding:20px;color:var(--text-muted)>⏳ 数据加载中，请稍后再试</div>';return;}
  var html='';
  for(var ci=0;ci<S.allData.categories.length;ci++){
    var c=S.allData.categories[ci];var rm=c.randomMode||'';var isNsfw=c.name==='NSFW'||c.name==='NSFW标签';
    html+='<div style=margin-bottom:8px;padding:6px 8px;border:1px solid var(--border);border-radius:4px>'+(isNsfw?'<div style=font-size:9px;color:var(--warning);margin-bottom:2px>🔞 NSFW 分类 — 受「允许 NSFW」开关控制，关闭时整个大类不参与随机（改名会导致开关失效）</div>':'');
    html+='<div style=display:flex;align-items:center;gap:6px;margin-bottom:4px;flex-wrap:wrap><b>📂 '+esc(c.name)+'</b> 随机模式: <select class=cr-cat data-cat="'+esc(c.name)+'" style=font-size:10px;padding:2px 6px;border:1px solid var(--border);border-radius:3px;background:var(--bg-primary);color:var(--text-primary);outline:none><option value="">正常</option><option value="singlePool"'+(rm==='singlePool'?' selected':'')+'>全局互斥</option></select></div>';
    for(var si=0;si<c.subcategories.length;si++){
      var sc=c.subcategories[si];var st=sc.type||'';var pg=sc.poolGroup||'';
      html+='<div style=display:flex;align-items:center;gap:4px;margin:2px 0;padding:2px 6px;font-size:10px;border-radius:3px;background:var(--bg-tertiary)><span style=flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap>📁 '+esc(sc.name)+'</span>';
      html+='互斥: <select class=cr-sc data-cat="'+esc(c.name)+'" data-sc="'+esc(sc.name)+'" style=font-size:9px;padding:1px 4px;border:1px solid var(--border);border-radius:3px;background:var(--bg-primary);color:var(--text-primary);outline:none><option value="">正常</option><option value="single"'+(st==='single'?' selected':'')+'>互斥</option></select>';
      html+=' 同组: <input class=cr-pg data-cat="'+esc(c.name)+'" data-sc="'+esc(sc.name)+'" value="'+esc(pg)+'" placeholder="组名" style=width:60px;font-size:9px;padding:1px 4px;border:1px solid var(--border);border-radius:3px;background:var(--bg-primary);color:var(--text-primary);outline:none>';
      html+='</div>';
    }
    html+='</div>';
  }
  el('conflict-body').innerHTML=html||'<div style=text-align:center;padding:20px;color:var(--text-muted)>暂无分类数据</div>';
}
el('btn-conflict-open').addEventListener('click',_openConflictRules);
el('btn-conflict-close').addEventListener('click',function(){el('modal-conflict').style.display='none';});
el('btn-conflict-reset').addEventListener('click',function(){
  if(!S.allData||!S.allData.categories){toast('数据未加载');return;}
  // 将所有下拉框和输入框重置为默认值（空）
  el('conflict-body').querySelectorAll('.cr-cat').forEach(function(s){s.value='';});
  el('conflict-body').querySelectorAll('.cr-sc').forEach(function(s){s.value='';});
  el('conflict-body').querySelectorAll('.cr-pg').forEach(function(i){i.value='';});
  toast('已恢复默认，点击「保存并生效」即可写入');
});
el('btn-conflict-save').addEventListener('click',function(){
  var mode=document.querySelector('#modal-ui-settings')?'phrase':'phrase';
  var cats=el('conflict-body').querySelectorAll('[class^=cr-]');if(!cats.length){toast('没有可保存的规则');return;}
  // 使用之前加载时确定的模式
  var tagMode=S.tagMode||'phrase';
  // 收集大类规则
  var rules={};
  el('conflict-body').querySelectorAll('.cr-cat').forEach(function(sel){
    var cn=sel.dataset.cat;if(!rules[cn])rules[cn]={};
    rules[cn].randomMode=sel.value||null;
  });
  // 收集子类规则
  el('conflict-body').querySelectorAll('.cr-sc,.cr-pg').forEach(function(el2){
    var cn=el2.dataset.cat,sc=el2.dataset.sc;if(!cn||!sc)return;
    if(!rules[cn])rules[cn]={};if(!rules[cn].subs)rules[cn].subs={};if(!rules[cn].subs[sc])rules[cn].subs[sc]={};
    if(el2.classList.contains('cr-sc'))rules[cn].subs[sc].type=el2.value||null;
    if(el2.classList.contains('cr-pg'))rules[cn].subs[sc].poolGroup=el2.value||null;
  });
  api('/api/tags/conflict-rules',{method:'POST',body:{mode:tagMode,rules:rules}}).then(function(r){
    if(r.ok){S._conflictUnsaved=true;toast('✅ 规则已保存，将在下次随机时生效','success');el('modal-conflict').style.display='none';loadAllData();}
    else{toast('保存失败: '+(r.error||'未知错误'));}
  });
});
// 页面启动时自动检查
(function(){
  var lastCheck=localStorage.getItem('grimoire2_update_last_check')||'';
  var today=new Date().toDateString();
  if(lastCheck===today)return;
  localStorage.setItem('grimoire2_update_last_check',today);
  setTimeout(function(){_checkUpdate(true);},3000);
})();

el('rand-count').addEventListener('input',function(){el('rand-count-display').textContent=this.value;});
el('rand-count').addEventListener('change',saveUiSettings);
el('btn-random').addEventListener('click',function(){if(!S.allData)return;var lockedPos=S.posTags.filter(function(t){return t.locked;});var lockedNeg=S.negTags.filter(function(t){return t.locked;});_pushUndo();S.posTags=[];S.negTags=[];for(var i=0;i<lockedNeg.length;i++)S.negTags.push(lockedNeg[i]);var pk=_genRandomTags(lockedPos);S.posTags=pk;refreshPanel('positive');updatePreview();if(!S.isSearching)renderGrid();toast('随机生成 '+pk.length+' 个标签');});
el('btn-batch-add').addEventListener('click',function(){el('modal-batch').style.display='';el('batch-input').value='';el('batch-result').textContent='';el('batch-input').focus();});
el('btn-batch-cancel').addEventListener('click',function(){el('modal-batch').style.display='none';});
el('btn-batch-confirm').addEventListener('click',function(){batchAddTags('positive');});
el('btn-batch-neg').addEventListener('click',function(){batchAddTags('negative');});
function batchAddTags(panel){var raw=el('batch-input').value.trim();if(!raw){toast('请输入标签');return;}var lines=raw.split(/[\n\r]+/).map(function(s){return s.trim();}).filter(function(s){return s.length>0;});var found=0;var nf=[];for(var i=0;i<lines.length;i++){var key=lines[i].split(/[,，]/)[0].trim();if(!key)continue;var kl=key.toLowerCase();var match=null;for(var ci=0;ci<S.allData.categories.length&&!match;ci++){var c=S.allData.categories[ci];for(var si=0;si<c.subcategories.length&&!match;si++){var sc=c.subcategories[si];for(var ti=0;ti<sc.tags.length&&!match;ti++){var t=sc.tags[ti];if(t.en.toLowerCase()===kl||t.en.toLowerCase().includes(kl)||(t.zh&&(t.zh===key||t.zh.includes(key)))){match=t;}}}}if(match){if(!isSelected(match.en,panel)){addTag(match.en,match.zh||match.en,panel);}found++;}else{nf.push(key);}}var result=el('batch-result');if(found===lines.length){result.innerHTML='✅ 成功添加 <b>'+found+'</b> 个标签';result.style.color='var(--success)';}else{var msg='⚠ 找到 <b>'+found+'</b>/'+lines.length+' 个标签';if(nf.length>0)msg+='<br><span style=font-size:10px>未匹配: '+nf.join(', ')+'</span>';result.innerHTML=msg;result.style.color='var(--warning)';}}
el('btn-save-preset').addEventListener('click',function(){if(S.posTags.length===0&&S.negTags.length===0){toast('请先选择标签');return;}el('modal-save').style.display='';el('save-preset-name').value='';el('save-preset-name').focus();});
el('btn-save-confirm').addEventListener('click',function(){var nm=el('save-preset-name').value.trim();if(!nm){toast('请输入名称');return;}var w={};S.posTags.forEach(function(t){w[t.en]=t.weight;});var nw={};S.negTags.forEach(function(t){nw[t.en]=t.weight;});api('/api/presets/save',{method:'POST',body:{name:nm,tags:S.posTags.map(function(t){return t.en;}),weights:w,negative_tags:S.negTags.map(function(t){return t.en;}),negative_weights:nw}}).then(function(r){if(r.ok){toast('已保存: '+nm);el('modal-save').style.display='none';loadPresets();}else{toast(r.error||'未知错误');}});});
el('btn-save-cancel').addEventListener('click',function(){el('modal-save').style.display='none';});
el('btn-add-category').addEventListener('click',openNewCat);
el('btn-new-cat-confirm').addEventListener('click',submitNewCat);
el('btn-new-cat-cancel').addEventListener('click',function(){el('modal-new-cat').style.display='none';});
el('btn-new-sc-confirm').addEventListener('click',submitNewSc);
el('btn-new-sc-cancel').addEventListener('click',function(){el('modal-new-sc').style.display='none';});
el('btn-tag-form-confirm').addEventListener('click',submitTagForm);
el('btn-tag-form-cancel').addEventListener('click',function(){el('modal-tag-form').style.display='none';});
el('btn-sc-batch-confirm').addEventListener('click',function(){var cat=el('sc-batch-cat').textContent;var sc=el('sc-batch-sc').textContent;var raw=el('sc-batch-input').value.trim();if(!raw){toast('请输入标签');return;}var lines=raw.split('\n').map(function(s){return s.trim();}).filter(function(s){return s.length>0;});var done=0,fail=0;var next=function(i){if(i>=lines.length){el('sc-batch-result').innerHTML='✅ 成功添加 <b>'+done+'</b> 个'+(fail>0?', ⚠ '+fail+' 个失败':'')+(fail>0?'':' 🎉');el('sc-batch-result').style.color=fail>0?'var(--warning)':'var(--success)';if(fail===0){setTimeout(function(){el('modal-batch-sc').style.display='none';loadAllData();},800);}return;}var parts=lines[i].split(/[,，]/).map(function(s){return s.trim();});var en=parts[0];var zh=parts[1]||en;if(!en){next(i+1);return;}api('/api/custom-tags/add',{method:'POST',body:{category:cat,subcategory:sc,en:en,zh:zh}}).then(function(r){if(r.ok)done++;else fail++;next(i+1);});};next(0);});
el('btn-sc-batch-cancel').addEventListener('click',function(){el('modal-batch-sc').style.display='none';});
el('btn-batch-del-tags-confirm').addEventListener('click',function(){var cat=el('batch-del-cat').textContent;var sc=el('batch-del-sc').textContent;var raw=el('batch-del-input').value.trim();if(!raw){toast('请输入标签');return;}var lines=raw.split(/[\n\r]+/).map(function(s){return s.trim();}).filter(function(s){return s.length>0;});var done=0,fail=0;var next=function(i){if(i>=lines.length){el('batch-del-result').innerHTML='✅ 已删除 <b>'+done+'</b> 个'+(fail>0?', ⚠ '+fail+' 个失败':'')+(fail>0?'':' 🎉');el('batch-del-result').style.color=fail>0?'var(--warning)':'var(--success)';if(done>0){setTimeout(function(){el('modal-batch-del').style.display='none';loadAllData();},800);}return;}var key=lines[i].split(/[,，]/)[0].trim();if(!key){next(i+1);return;}api('/api/custom-tags/delete',{method:'POST',body:{category:cat,subcategory:sc,en:key}}).then(function(r){if(r.ok)done++;else fail++;next(i+1);});};next(0);});
el('btn-batch-del-cancel').addEventListener('click',function(){el('modal-batch-del').style.display='none';});
el('btn-import-confirm').addEventListener('click',function(){var t=el('import-preset-json').value.trim();if(!t)return;try{var d=JSON.parse(t);if(!d.name){toast('缺少名称');return;}api('/api/presets/import',{method:'POST',body:d}).then(function(r){if(r.ok){toast('已导入: '+d.name);el('modal-import').style.display='none';loadPresets();}else{toast('失败: '+r.error);}});}catch(e){toast('JSON格式错误');}});
el('btn-import-cancel').addEventListener('click',function(){el('modal-import').style.display='none';});
checkComfyUI();loadWorkflows();
el('btn-comfyui-refresh').addEventListener('click',function(){checkComfyUI();loadWorkflows();});
el('btn-comfyui-help').addEventListener('click',function(){el('modal-comfyui-help').style.display='';});
el('btn-comfyui-help-m').addEventListener('click',function(){el('modal-comfyui-help').style.display='';});
el('btn-comfyui-help-close').addEventListener('click',function(){el('modal-comfyui-help').style.display='none';});
el('btn-comfyui-lang').addEventListener('click',function(){S.comfyuiLang=S.comfyuiLang==='zh'?'en':'zh';this.textContent=S.comfyuiLang==='zh'?'中':'EN';this.classList.toggle('active',S.comfyuiLang==='en');saveUiSettings();});
el('btn-comfyui-send').addEventListener('click',function(){try{S.comfyuiStopped=false;var wf=el('comfyui-workflow').value;if(!wf){toast('请先选择工作流');return;}var prompt=getCuiPrompt();if(!prompt.trim()){toast('提示词为空');return;}var count=parseInt(el('comfyui-count').value)||1;var w=parseInt(el('comfyui-width').value)||null;var h=parseInt(el('comfyui-height').value)||null;_queueWithRefine(prompt,wf,w,h,count);}catch(e){toast('发送失败: '+e.message);}});
el('btn-comfyui-stop').addEventListener('click',function(){S.comfyuiStopped=true;S.comfyuiQueue=S.comfyuiQueue.filter(function(x){return x.done;});updateQueueUI();toast('当前任务完成后终止');});
el('btn-comfyui-clear-queue').addEventListener('click',function(){S.comfyuiQueue=S.comfyuiQueue.filter(function(x){return x.done;});updateQueueUI();toast('已清空待处理队列');if(_cuiWS){try{_cuiWS.close()}catch(e){}_cuiWS=null;}});
el('btn-comfyui-random').addEventListener('click',function(){try{var wf=el('comfyui-workflow').value;if(!wf){toast('请先选择工作流');return;}if(!S.allData){toast('数据未加载');return;}var count=parseInt(el('comfyui-count').value)||4;var w=parseInt(el('comfyui-width').value)||null;var h=parseInt(el('comfyui-height').value)||null;var usedPrompts={};var pkList=[];for(var n=0;n<count;n++){var pk=_genRandomTags();if(pk.length===0)continue;var prompt=_tagsToPrompt(pk);if(!prompt.trim())continue;if(usedPrompts[prompt])continue;usedPrompts[prompt]=true;pkList.push({pk:pk,en:prompt});}if(pkList.length===0){toast('未能生成有效提示词');return;}function _addNext(i){if(i>=pkList.length){if(!S.comfyuiRunning)_execNextQueue();updateQueueUI();toast('🎲 已添加 '+pkList.length+' 张随机生图到队列');return;}var it=pkList[i];var llmPrompt=(function(pk){var isZh=el("llm-lang").value=="zh",cats={},order=[];for(var i=0;i<pk.length;i++){var t=pk[i],cn=t.category||"未分类";if(!cats[cn]){cats[cn]=[];order.push(cn);}cats[cn].push(isZh?(t.zh||t.en):t.en);}var parts=[];for(var i=0;i<order.length;i++)parts.push("["+order[i]+"] "+cats[order[i]].join(", "));return parts.join("\n");})(it.pk);var p=el('llm-auto-refine').checked?function(cb){el('comfyui-result').innerHTML='⏳ AI润色中...('+(i+1)+'/'+pkList.length+')';el('comfyui-result').style.color='var(--text-muted)';_callLlm(llmPrompt,function(text){var r=text||it.en;if(S.template)r=S.template.replace(/{tags}/g,r);S.llmHistory.unshift(r);if(S.llmHistory.length>100)S.llmHistory.pop();saveLlmHistory();cb(r);});}:function(cb){cb(it.en);};p(function(final){S.comfyuiQueue.push({idx:S.comfyuiQueue.length,body:{prompt:final,workflow:wf,width:w,height:h,neg_template:(S.negTemplateAuto?S.negTemplate:''),load_image:S.loadImage||null,queued_tags:it.pk.map(function(x){return x.en;})},done:false});_saveGenHistory(final);_addNext(i+1);});}_addNext(0);}catch(e){toast('随机失败: '+e.message);}});
// 手写生图
el('btn-comfyui-manual').addEventListener('click',function(){el('modal-manual-prompt').style.display='';el('manual-prompt-input').focus();});
// 加载图片功能（3插槽）
S.loadImage=[{node_id:null,filename:null},{node_id:null,filename:null},{node_id:null,filename:null}];
try{var _li=JSON.parse(localStorage.getItem('grimoire2_loadimg')||'null');if(_li){if(Array.isArray(_li)&&_li.length===3)S.loadImage=_li;else if(_li.node_id)S.loadImage=[{node_id:_li.node_id,filename:_li.filename},{node_id:null,filename:null},{node_id:null,filename:null}];}}catch(e){}
function _saveLoadImage(){localStorage.setItem('grimoire2_loadimg',JSON.stringify(S.loadImage));}
function _fillLoadImgSlots(nodes){for(var i=0;i<3;i++){var sel=el('loadimg-node-'+i);sel.innerHTML='<option value="">-- 节点 --</option>';for(var j=0;j<nodes.length;j++){sel.innerHTML+='<option value="'+nodes[j].id+'">节点 '+nodes[j].id+(nodes[j].title?' ('+nodes[j].title+')':'')+'</option>';}if(S.loadImage[i]&&S.loadImage[i].node_id)sel.value=S.loadImage[i].node_id;var st=el('loadimg-status-'+i);if(S.loadImage[i]&&S.loadImage[i].filename){st.textContent='✅ '+S.loadImage[i].filename;st.style.color='var(--success)';}else{st.textContent='';}}}
function _doUploadImageSlot(file,idx){
  var reader=new FileReader();
  reader.onload=function(e){el('loadimg-preview-img-'+idx).src=e.target.result;el('loadimg-preview-'+idx).style.display='block';};
  reader.readAsDataURL(file);
  el('loadimg-status-'+idx).textContent='上传中...';el('loadimg-status-'+idx).style.color='var(--text-muted)';
  var formData=new FormData();formData.append('file',file);
  fetch('/api/comfyui/upload-image',{method:'POST',body:formData}).then(function(r){return r.json();}).then(function(r){
    if(r.ok){S.loadImage[idx]={node_id:el('loadimg-node-'+idx).value||null,filename:r.filename};_saveLoadImage();el('loadimg-status-'+idx).textContent='✅ '+r.filename;el('loadimg-status-'+idx).style.color='var(--success)';}else{el('loadimg-status-'+idx).textContent='失败: '+(r.error||'未知');el('loadimg-status-'+idx).style.color='var(--danger)';}
  });
}
// 拖拽上传（桌面端）
var _loadImgBtn=el('btn-comfyui-loadimg');
_loadImgBtn.addEventListener('dragover',function(e){e.preventDefault();e.stopPropagation();this.style.borderColor='var(--accent)';this.style.background='var(--accent-glow)';});
_loadImgBtn.addEventListener('dragleave',function(e){this.style.borderColor='';this.style.background='';});
_loadImgBtn.addEventListener('drop',function(e){
  e.preventDefault();e.stopPropagation();this.style.borderColor='';this.style.background='';
  var file=e.dataTransfer.files[0];if(!file||!file.type.startsWith('image/')){toast('请拖入图片文件');return;}
  var wf=el('comfyui-workflow').value;if(!wf){toast('请先选择工作流');return;}
  el('modal-loadimg').style.display='';
  api('/api/comfyui/loadimage-nodes?file='+encodeURIComponent(wf)).then(function(r){_fillLoadImgSlots(r.nodes||[]);});
  for(var si=0;si<3;si++){if(!S.loadImage[si]||!S.loadImage[si].filename){_doUploadImageSlot(file,si);return;}}
  _doUploadImageSlot(file,0);
});
el('btn-comfyui-loadimg').addEventListener('click',function(){
  var wf=el('comfyui-workflow').value;if(!wf){toast('请先选择工作流');return;}
  el('modal-loadimg').style.display='';
  api('/api/comfyui/loadimage-nodes?file='+encodeURIComponent(wf)).then(function(r){_fillLoadImgSlots(r.nodes||[]);});
});
// 3个插槽的上传按钮
for(var si=0;si<3;si++){(function(idx){
  el('btn-loadimg-upload-'+idx).addEventListener('click',function(){var file=el('loadimg-file-'+idx).files[0];if(!file){toast('请先选择图片');return;}_doUploadImageSlot(file,idx);});
  el('loadimg-file-'+idx).addEventListener('change',function(){var f=this.files[0];if(!f)return;var reader=new FileReader();reader.onload=function(e){el('loadimg-preview-img-'+idx).src=e.target.result;el('loadimg-preview-'+idx).style.display='block';};reader.readAsDataURL(f);});
})(si);}
el('btn-loadimg-close').addEventListener('click',function(){el('modal-loadimg').style.display='none';});
el('btn-loadimg-clear').addEventListener('click',function(){for(var i=0;i<3;i++){S.loadImage[i]={node_id:null,filename:null};el('loadimg-status-'+i).textContent='';el('loadimg-preview-'+i).style.display='none';el('loadimg-file-'+i).value='';}_saveLoadImage();toast('已清除全部图片绑定');});
el('btn-manual-prompt-close').addEventListener('click',function(){el('modal-manual-prompt').style.display='none';});

// ===== 反推生图 =====
// 初始化反推系统指令
(function(){
  try{var rs=JSON.parse(localStorage.getItem('grimoire2_reverse_sys')||'null');if(rs)el('reverse-sysprompt').value=rs;}catch(e){}
})();
el('reverse-sysprompt').addEventListener('change',function(){
  localStorage.setItem('grimoire2_reverse_sys',JSON.stringify(this.value));
});
// 首次加载注入默认反推预设
(function(){
  if(localStorage.getItem('grimoire2_reverse_seeded')==='v4')return;
  localStorage.removeItem('grimoire2_reverse_presets');
  localStorage.setItem('grimoire2_reverse_seeded','v4');
  var defs=[
    {name:'🔍 通用反推',sys:'你是一个AI绘画提示词反推专家。仔细观察这张图片，输出一段可直接用于Stable Diffusion生图的英文提示词。按从整体到细节的顺序描述：画面内容与场景、人物外貌与服装、表情与动作、光线氛围与色彩、构图视角、艺术风格与画质。描述要具体、可执行，写出材质、光线、色彩、空间和景深的具体细节。完整一段英文，150词左右，末尾附【镜头：焦距_光圈_景深_对焦_背景处理】。只输出提示词。'},
    {name:'🎌 转二次元/动漫',sys:'你是一个AI绘画风格转换专家。分析这张图片的内容（人物、场景、构图、氛围），然后用动漫/二次元风格的英文词汇重新描述。保留原图的核心内容和构图，但将风格转换为anime style, 2D illustration, cel shading, clean linework等动漫视觉风格。不保留任何写实摄影词汇。完整一段英文。只输出提示词。'},
    {name:'📸 转真人写实',sys:'你是一个AI绘画风格转换专家。分析这张图片的内容，然后用真人写实/电影摄影风格的英文词汇重新描述。保留原图的核心内容和构图，但将所有元素转换为真实物理世界描述，使用photorealistic, 8K, detailed skin texture, professional photography等风格词。不保留任何动漫/二次元词汇。完整一段英文。只输出提示词。'},
    {name:'🎨 转油画/手绘',sys:'你是一个AI绘画风格转换专家。分析这张图片的内容，然后用传统油画/手绘风格的英文词汇重新描述。保留原图的核心内容和构图，但转换为传统艺术风格，使用oil painting, impasto, canvas texture, brush strokes, traditional media等词汇。完整一段英文。只输出提示词。'},
    {name:'🌃 转赛博朋克',sys:'你是一个AI绘画风格转换专家。分析这张图片的内容，保留人物的基本关系和构图骨架，但将所有视觉元素风格化为赛博朋克世界。用英文描述，融入cyberpunk, neon lights, rain-soaked streets, holographic displays, high-tech, dystopian等元素。完整一段英文。只输出提示词。'},
    {name:'📝 中文反推',sys:'仔细观察这张图片，用中文写一段流畅的画面描述，200字左右。按顺序描述：整体场景→人物细节→服装材质→光线色彩→构图氛围→艺术风格。用具体的、可见的词汇，不要评价。只输出描述。'}
  ];
  localStorage.setItem('grimoire2_reverse_presets',JSON.stringify(defs));
})();
// 反推并生图（使用选定插槽的图片）
el('btn-reverse-generate').addEventListener('click',function(){
  var slot=parseInt(el('reverse-slot').value)||0;
  var file=el('loadimg-file-'+slot).files[0];
  if(!file){toast('请先在插槽 #'+(slot+1)+' 上传图片');return;}
  var wf=el('comfyui-workflow').value;
  if(!wf){toast('请先选择工作流');return;}
  var rd=new FileReader();
  rd.onload=function(e){
    var base64=e.target.result.split(',')[1];
    var sys=el('reverse-sysprompt').value.trim()||'请描述这张图片的内容，输出英文提示词';
    toast('⏳ AI反推中...');
    el('reverse-result').style.display='block';
    el('reverse-result').textContent='⏳ 正在分析图片...';
    api('/api/llm/translate',{method:'POST',body:{prompt:'[图片]',sysprompt:sys,url:el('llm-url').value,model:el('llm-model').value,key:el('llm-key').value,image:base64}}).then(function(r){
      if(r.ok&&r.text){
        var reversePrompt=r.text.trim();
        el('reverse-result').textContent='✅ 反推结果: '+reversePrompt;
        var w=parseInt(el('comfyui-width').value)||null,h=parseInt(el('comfyui-height').value)||null;
        var over=getModelOverrides(),rs=el('comfyui-rand-seed').checked;
        var wfs=S.wfSettings[wf]||{},clipmap=_getClipMapping(),negTpl=S.negTemplateAuto?S.negTemplate:'';
        S.comfyuiQueue.push({idx:S.comfyuiQueue.length,body:{prompt:reversePrompt,workflow:wf,width:w,height:h,overrides:over,rand_seed:rs,wf_settings:wfs,clip_mapping:clipmap,neg_template:negTpl,load_image:S.loadImage||null},done:false});
        if(!S.comfyuiRunning)_execNextQueue();updateQueueUI();
        _saveGenHistory(reversePrompt);
        S.llmHistory.unshift(reversePrompt);if(S.llmHistory.length>100)S.llmHistory.pop();saveLlmHistory();
        el('modal-loadimg').style.display='none';
        toast('✅ 反推完成，已发送到队列');
      }else{
        el('reverse-result').textContent='❌ 反推失败: '+(r.error||'未知错误');
        toast('反推失败');
      }
    });
  };
  rd.readAsDataURL(file);
});
// 保存反推预设
el('btn-reverse-save-preset').addEventListener('click',function(){
  var nm=prompt('预设名称:');
  if(!nm)return;
  var list=(function(){try{return JSON.parse(localStorage.getItem('grimoire2_reverse_presets')||'[]');}catch(e){return[];}})();
  list=list.filter(function(x){return x.name!==nm;});
  list.push({name:nm,sys:el('reverse-sysprompt').value});
  localStorage.setItem('grimoire2_reverse_presets',JSON.stringify(list));
  toast('已保存: '+nm);
});
// 加载反推预设
el('btn-reverse-load-preset').addEventListener('click',function(){
  var list=(function(){try{return JSON.parse(localStorage.getItem('grimoire2_reverse_presets')||'[]');}catch(e){return[];}})();
  var div=el('reverse-presets-list');
  var html='';
  if(list.length===0){html='<div style="padding:20px;text-align:center;font-size:11px;color:var(--text-muted)">暂无保存的预设</div>';}
  else{
    for(var i=0;i<list.length;i++){
      var p=list[i],si=p.sys?p.sys.substring(0,60)+(p.sys.length>60?'...':''):'(空)';
      html+='<div style="display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--border);font-size:11px">';
      html+='<button class="rev-preset-load" data-idx="'+i+'" style="padding:2px 10px;border:1px solid var(--accent);border-radius:3px;background:none;color:var(--accent);cursor:pointer;font-size:10px;white-space:nowrap">加载</button>';
      html+='<div style="flex:1;min-width:0"><div style="font-weight:600">'+esc(p.name)+'</div><div style="font-size:10px;color:var(--text-muted)">'+esc(si)+'</div></div>';
      html+='<button class="rev-preset-del" data-idx="'+i+'" title="连点3次删除" style="border:none;background:none;color:var(--text-muted);cursor:pointer;font-size:12px">🗑</button>';
      html+='</div>';
    }
  }
  div.innerHTML=html;
  qsa('.rev-preset-load',div).forEach(function(b){b.addEventListener('click',function(){
    var p=list[parseInt(this.dataset.idx)];
    el('reverse-sysprompt').value=p.sys||'';
    localStorage.setItem('grimoire2_reverse_sys',JSON.stringify(p.sys||''));
    el('modal-reverse-presets').style.display='none';
    toast('已加载: '+p.name);
  });});
  qsa('.rev-preset-del',div).forEach(function(btn){btn.addEventListener('click',function(e){e.stopPropagation();e.preventDefault();
    var s=(parseInt(this.dataset.strike)||0)+1;this.dataset.strike=s;
    if(s>=3){
      var idx=parseInt(this.dataset.idx);
      var nl=list.filter(function(_,j){return j!==idx;});
      localStorage.setItem('grimoire2_reverse_presets',JSON.stringify(nl));
      list.splice(idx,1);
      this.parentElement.remove();
      toast('已删除');
    }else{this.textContent='🗑'+(3-s);this.style.color='var(--danger)';}
  });});
  el('modal-reverse-presets').style.display='';
});
el('btn-reverse-presets-close').addEventListener('click',function(){el('modal-reverse-presets').style.display='none';});
el('btn-manual-prompt-send').addEventListener('click',function(){
  var wf=el('comfyui-workflow').value;if(!wf){toast('请先选择工作流');return;}
  var text=el('manual-prompt-input').value.trim();if(!text){toast('请写提示词');return;}
  var w=parseInt(el('comfyui-width').value)||null;
  var h=parseInt(el('comfyui-height').value)||null;
  var count=parseInt(el('comfyui-count').value)||1;
  var over=getModelOverrides();var rs=el('comfyui-rand-seed').checked;
  var wfs=S.wfSettings[wf]||{};var clipmap=_getClipMapping();
  var negTpl=S.negTemplateAuto?S.negTemplate:'';
  var negPart=genPrompt(getSorted('negative'));
  // 如果没改过宽高就用工作流默认
  if(!w||!h){w=null;h=null;}
  function _addManual(finalPrompt){
    for(var n=0;n<count;n++){
      S.comfyuiQueue.push({idx:S.comfyuiQueue.length,body:{prompt:finalPrompt,workflow:wf,width:w,height:h,overrides:over,rand_seed:rs,wf_settings:wfs,clip_mapping:clipmap,neg_template:negTpl,load_image:S.loadImage||null},done:false});
    }
    _saveGenHistory(finalPrompt);
    if(!S.comfyuiRunning)_execNextQueue();updateQueueUI();
    el('modal-manual-prompt').style.display='none';
    toast('已添加 '+count+' 个手写任务到队列');
  }
  if(el('llm-auto-refine').checked){
    toast('⏳ AI润色中...');
    _callLlm(text,function(tt){
      var r=tt||text;
      if(!tt)toast('润色失败，使用原文');
      if(S.template)r=S.template.replace(/{tags}/g,r);
      if(negPart)r+='\n--neg '+negPart;
      S.llmHistory.unshift(r);if(S.llmHistory.length>100)S.llmHistory.pop();saveLlmHistory();
      _addManual(r);
    });
  }else{
    var fullPrompt=text;
    if(negPart)fullPrompt+='\n--neg '+negPart;
    _addManual(fullPrompt);
  }
});
el('btn-comfyui-size').addEventListener('click',function(){_openResolutionPicker();});
el('comfyui-width').addEventListener('change',saveUiSettings);
el('comfyui-height').addEventListener('change',saveUiSettings);
el('comfyui-count').addEventListener('change',saveUiSettings);

el('btn-template-toggle').addEventListener('click',function(){var b=el('template-body');if(!b)return;b.style.display=(b.style.display==='none'||!b.style.display)?'block':'none';});
el('template-input').addEventListener('input',function(){S.template=this.value;updatePreview();saveUiSettings();});
el('btn-template-reset').addEventListener('click',function(){S.template='';el('template-input').value='';updatePreview();saveUiSettings();});
el('btn-template-save').addEventListener('click',function(){var t=el('template-input').value.trim();if(!t){toast('模板为空');return;}var nm=prompt('模板名称:');if(!nm)return;var list=[];try{list=JSON.parse(localStorage.getItem('grimoire2_templates')||'[]');}catch(e){}list=list.filter(function(x){return x.name!==nm;});list.push({name:nm,text:t});localStorage.setItem('grimoire2_templates',JSON.stringify(list));_syncSave({templates:1});toast('已保存: '+nm);});
el('btn-template-load').addEventListener('click',function(){var list=[];try{list=JSON.parse(localStorage.getItem('grimoire2_templates')||'[]');}catch(e){}var div=el('template-load-list');var html='';for(var i=0;i<list.length;i++){html+='<div class=temp-load-item style=display:flex;align-items:center;gap:4px;padding:6px 8px;border-bottom:1px solid var(--border);font-size:11px><button class=temp-load-btn data-idx='+i+' style=padding:2px 8px;border:1px solid var(--accent);border-radius:3px;background:none;color:var(--accent);cursor:pointer;font-size:10px;white-space:nowrap;flex-shrink:0>加载</button><span style=flex:1;font-weight:500>'+esc(list[i].name)+'</span><span style=font-size:10px;color:var(--text-muted);max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap>'+esc(list[i].text.length>40?list[i].text.substring(0,40)+'...':list[i].text)+'</span><button class=temp-load-del data-name='+esc(list[i].name)+' style=border:none;background:none;color:var(--text-muted);cursor:pointer;font-size:11px>✕</button></div>';}div.innerHTML=html||'<div style=padding:20px;text-align:center;color:var(--text-muted);font-size:11px>暂无保存的模板</div>';qsa('.temp-load-btn',div).forEach(function(b){b.addEventListener('click',function(e){e.stopPropagation();var idx=parseInt(this.dataset.idx);var t=list[idx];if(t){S.template=t.text;el('template-input').value=t.text;updatePreview();saveUiSettings();el('modal-template-load').style.display='none';toast('已加载: '+t.name);}});});qsa('.temp-load-del',div).forEach(function(b){b.addEventListener('click',function(e){e.stopPropagation();var s=parseInt(this.dataset.strike||'0');s++;this.dataset.strike=s;if(s<3){var r=3-s;this.textContent=r;this.style.color='var(--danger)';if(this._delTimer)clearTimeout(this._delTimer);this._delTimer=setTimeout(function(){b.dataset.strike='0';b.textContent='✕';b.style.color='';},3000);}else{var nm=this.dataset.name;var nl=list.filter(function(x){return x.name!==nm;});localStorage.setItem('grimoire2_templates',JSON.stringify(nl));_syncSave({templates:1});el('template-load-list').removeChild(this.parentElement);if(nl.length===0)div.innerHTML='<div style=padding:20px;text-align:center;color:var(--text-muted);font-size:11px>暂无保存的模板</div>';}});});el('modal-template-load').style.display='';});
el('btn-template-load-close').addEventListener('click',function(){el('modal-template-load').style.display='none';});
// 负面提示词预设
function loadNegTemplate(){try{var d=JSON.parse(localStorage.getItem('grimoire2_negtpl')||'null');if(d){S.negTemplate=d.text||'';S.negTemplateAuto=d.auto||false;}else{S.negTemplate='';S.negTemplateAuto=false;}if(el('neg-template-input'))el('neg-template-input').value=S.negTemplate;if(el('neg-template-auto'))el('neg-template-auto').checked=S.negTemplateAuto;}catch(e){S.negTemplate='';S.negTemplateAuto=false;}
  if(!S.negTemplate&&!localStorage.getItem('grimoire2_negtpl_seeded')){
    S.negTemplate='low quality, worst quality, blurry, bad anatomy, bad hands, extra fingers, missing fingers, deformed, disfigured, ugly, watermark, text, signature';
    if(el('neg-template-input'))el('neg-template-input').value=S.negTemplate;
    localStorage.setItem('grimoire2_negtpl_seeded','1');
  }
}
function saveNegTemplate(){var d={text:el('neg-template-input').value,auto:el('neg-template-auto').checked};S.negTemplate=d.text;S.negTemplateAuto=d.auto;localStorage.setItem('grimoire2_negtpl',JSON.stringify(d));_syncSave({negtpl:1});}
loadNegTemplate();
el('btn-neg-template-toggle').addEventListener('click',function(){var b=el('neg-template-body');if(!b)return;b.style.display=(b.style.display==='none'||!b.style.display)?'block':'none';});
el('neg-template-input').addEventListener('input',function(){S.negTemplate=this.value;});
el('neg-template-auto').addEventListener('change',function(){S.negTemplateAuto=this.checked;saveNegTemplate();});
el('btn-neg-template-reset').addEventListener('click',function(){S.negTemplate='';el('neg-template-input').value='';saveNegTemplate();});
el('btn-neg-template-save').addEventListener('click',function(){
  var t=el('neg-template-input').value.trim();if(!t){toast('内容为空');return;}
  var nm=prompt('预设名称:');if(!nm)return;
  var list=[];try{list=JSON.parse(localStorage.getItem('grimoire2_negtpl_list')||'[]');}catch(e){}
  list=list.filter(function(x){return x.name!==nm;});
  list.push({name:nm,text:t});localStorage.setItem('grimoire2_negtpl_list',JSON.stringify(list));_syncSave({negtpl_list:1});toast('已保存: '+nm);
});
el('btn-neg-template-load').addEventListener('click',function(){
  var list=[];try{list=JSON.parse(localStorage.getItem('grimoire2_negtpl_list')||'[]');}catch(e){}
  if(list.length===0){
    list=[
      {name:'基础画质负面(EN)',text:'low quality, worst quality, blurry, bad anatomy, bad hands, extra fingers, missing fingers, deformed, disfigured, ugly, watermark, text, signature, jpeg artifacts, out of frame, cropped'},
      {name:'基础画质负面(CN)',text:'低质量, 最差质量, 模糊, 结构崩坏, 手部崩坏, 多余手指, 缺手指, 变形, 畸形, 丑陋, 水印, 文字, 签名, JPEG噪点, 出画, 被裁切'},
      {name:'肖像负面(EN)',text:'ugly face, distorted face, bad face, extra digit, fewer digits, bad proportions, disfigured, clone, duplicate, extra limbs, missing limbs, mutated, long neck, long body, twisted body, asymmetrical, childish'},
      {name:'风景负面(EN)',text:'people, person, human, girl, boy, portrait, face, ugly, blurry, low quality, worst quality, watermark, text, signature, frame, border'},
      {name:'通用全屏蔽(EN)',text:'nsfw, nude, naked, gore, horror, mutated, deformed, bad anatomy, bad hands, extra fingers, missing fingers, ugly, blurry, low quality, worst quality, watermark, text, signature, jpeg artifacts, disfigured, clone, duplicate, extra limbs, missing limbs, fused fingers, too many fingers, long neck'},
      {name:'动漫肖像负面(EN)',text:'realistic, photorealistic, 3d, render, lowres, bad anatomy, bad hands, text, error, missing fingers, extra digit, fewer digits, cropped, worst quality, low quality, normal quality, jpeg artifacts, signature, watermark, username, blurry, artist name'},
    ];
    localStorage.setItem('grimoire2_negtpl_list',JSON.stringify(list));
  }
  var html='';
  for(var i=0;i<list.length;i++){
    html+='<div style="display:flex;align-items:center;gap:4px;padding:8px 10px;border-bottom:1px solid var(--border);font-size:11px">';
    html+='<button class=negtpl-load-btn data-idx='+i+' style="padding:3px 10px;border:1px solid var(--accent);border-radius:3px;background:none;color:var(--accent);cursor:pointer;font-size:10px;white-space:nowrap;flex-shrink:0">加载</button>';
    html+='<span style=flex:1;font-weight:500>'+esc(list[i].name)+'</span>';
    html+='<span style=font-size:10px;color:var(--text-muted);max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap>'+esc(list[i].text.length>30?list[i].text.substring(0,30)+'...':list[i].text)+'</span>';
    html+='<button class=negtpl-del-btn data-name='+esc(list[i].name)+' style=border:none;background:none;color:var(--text-muted);cursor:pointer;font-size:12px>✕</button>';
    html+='</div>';
  }
  var div=el('template-load-list');div.innerHTML=html||'<div style=padding:20px;text-align:center;color:var(--text-muted);font-size:11px>暂无保存的预设</div>';
  qsa('.negtpl-load-btn',div).forEach(function(b){b.addEventListener('click',function(e){e.stopPropagation();var t=list[parseInt(this.dataset.idx)];if(t){S.negTemplate=t.text;el('neg-template-input').value=t.text;saveNegTemplate();el('modal-template-load').style.display='none';toast('已加载: '+t.name);}});});
  qsa('.negtpl-del-btn',div).forEach(function(b){b.addEventListener('click',function(e){e.stopPropagation();var s=parseInt(this.dataset.strike||'0');s++;this.dataset.strike=s;if(s<3){var r=3-s;this.textContent=r;this.style.color='var(--danger)';if(this._delTimer)clearTimeout(this._delTimer);this._delTimer=setTimeout(function(){b.dataset.strike='0';b.textContent='✕';b.style.color='';},3000);}else{var nm=this.dataset.name;var nl=list.filter(function(x){return x.name!==nm;});localStorage.setItem('grimoire2_negtpl_list',JSON.stringify(nl));_syncSave({negtpl_list:1});el('template-load-list').removeChild(this.parentElement);if(nl.length===0)div.innerHTML='<div style=padding:20px;text-align:center;color:var(--text-muted);font-size:11px>暂无保存的预设</div>';}})});
  el('modal-template-load').style.display='';
});
el('btn-llm-toggle').addEventListener('click',function(){var b=el('llm-body');if(!b)return;b.style.display=(b.style.display==='none'||!b.style.display)?'block':'none';});
// 随机配置方案（保存/加载 catLimits + scLimits + catModes）
function _getRandProfiles(){try{return JSON.parse(localStorage.getItem('grimoire2_randprof')||'[]');}catch(e){return[];}}
function _saveRandProfiles(list){localStorage.setItem('grimoire2_randprof',JSON.stringify(list));_syncSave({randprof:1});}
function _renderRandProfiles(){
  var list=_getRandProfiles();
  var div=el('rand-profile-list');
  if(list.length===0){div.innerHTML='<div style=\"padding:12px;text-align:center;color:var(--text-muted);font-size:11px\">暂无保存的方案</div>';return;}
  var html='';
  for(var i=0;i<list.length;i++){
    var p=list[i];
    var cats=Object.keys(p.catLimits||{}).filter(function(k){return p.catLimits[k];});
    html+='<div style=\"display:flex;align-items:center;gap:6px;padding:8px 0;border-bottom:1px solid var(--border);font-size:11px\">';
    html+='<span style=flex:1;font-weight:500>'+esc(p.name)+'</span><span style=\"font-size:10px;color:var(--text-muted)\">'+cats.length+'类</span>';
    html+='<button class=randprof-load-btn data-idx='+i+' style=\"padding:3px 8px;border:1px solid var(--accent);border-radius:3px;background:none;color:var(--accent);cursor:pointer;font-size:10px;white-space:nowrap\">加载</button>';
    html+='<button class=randprof-del-btn data-idx='+i+' style=border:none;background:none;color:var(--text-muted);cursor:pointer;font-size:12px>✕</button>';
    html+='</div>';
  }
  div.innerHTML=html;
  qsa('.randprof-load-btn',div).forEach(function(b){b.addEventListener('click',function(){
    var p=list[parseInt(this.dataset.idx)];
    S.catLimits=JSON.parse(JSON.stringify(p.catLimits||{}));
    S.scLimits=JSON.parse(JSON.stringify(p.scLimits||{}));
    S.catModes=JSON.parse(JSON.stringify(p.catModes||{}));
    saveCatLimits();saveScLimits();saveCatModes();
    renderTree();if(_isMobile)_buildMobileDrawer();
    el('modal-rand-profile').style.display='none';
    toast('已加载方案: '+p.name);
  });});
  qsa('.randprof-del-btn',div).forEach(function(b){b.addEventListener('click',function(e){
    e.stopPropagation();
    var nl=list.filter(function(_,j){return j!==parseInt(b.dataset.idx);});
    _saveRandProfiles(nl);_renderRandProfiles();
  });});
}
el('btn-rand-profile').addEventListener('click',function(){
  el('modal-rand-profile').style.display='';
  el('rand-profile-name').value='';
  _renderRandProfiles();
});
el('btn-rand-profile-close').addEventListener('click',function(){el('modal-rand-profile').style.display='none';});
el('btn-rand-profile-save').addEventListener('click',function(){
  var nm=el('rand-profile-name').value.trim();if(!nm){toast('请输入方案名称');return;}
  var list=_getRandProfiles();
  list=list.filter(function(x){return x.name!==nm;});
  list.push({name:nm,catLimits:JSON.parse(JSON.stringify(S.catLimits)),scLimits:JSON.parse(JSON.stringify(S.scLimits)),catModes:JSON.parse(JSON.stringify(S.catModes))});
  _saveRandProfiles(list);_renderRandProfiles();el('rand-profile-name').value='';
  toast('已保存方案: '+nm);
});
var _llmDefaults={openai:{url:'https://api.openai.com/v1',model:'gpt-4o-mini'},lmstudio:{url:'http://127.0.0.1:1234/v1',model:''},ollama:{url:'http://127.0.0.1:11434/v1',model:'qwen2.5'},custom:{url:'',model:''}};
function loadLlmConfig(){
  // 优先从服务端加载（手机/桌面共享）
  api('/api/llm/config').then(function(srv){
    var s=srv&&srv.prov?srv:null;
    if(!s){try{var d=localStorage.getItem('grimoire2_llm');if(d)s=JSON.parse(d);}catch(e){}}
    if(s){
      el('llm-provider').value=s.prov||'openai';el('llm-url').value=s.url||'';el('llm-model').value=s.model||'';
      el('llm-key').value=s.key||'';el('llm-sysprompt').value=s.sys||'';el('llm-auto-refine').checked=s.auto||false;
      el('llm-lang').value=s.lang||'en';el('llm-concurrent').checked=s.allowCon||false;if(el('llm-unload'))el('llm-unload').checked=s.unload||false;
    }
  }).catch(function(){
    try{var d=localStorage.getItem('grimoire2_llm');if(d){var s=JSON.parse(d);
      el('llm-provider').value=s.prov||'openai';el('llm-url').value=s.url||'';el('llm-model').value=s.model||'';
      el('llm-key').value=s.key||'';el('llm-sysprompt').value=s.sys||'';el('llm-auto-refine').checked=s.auto||false;
      el('llm-lang').value=s.lang||'en';el('llm-concurrent').checked=s.allowCon||false;if(el('llm-unload'))el('llm-unload').checked=s.unload||false;
    }}catch(e){}
  });
}
function _unloadLLM(){var cb=el('llm-unload');if(!cb||!cb.checked)return;var prov=el('llm-provider').value;var base=el('llm-url').value.replace(/\/v1\/?$/,'').replace(/\/$/,'');if(prov==='ollama'&&base){fetch(base+'/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:el('llm-model').value||'qwen2.5','keep_alive':'0m'})}).catch(function(){});}else if(prov==='lmstudio'&&base){var mn=el('llm-model').value||'model';api('/api/llm/unload-model',{method:'POST',body:{instance_id:mn,base_url:base}}).catch(function(){});}}
function saveLlmConfig(){
  var s={prov:el('llm-provider').value,url:el('llm-url').value,model:el('llm-model').value,key:el('llm-key').value,sys:el('llm-sysprompt').value,auto:el('llm-auto-refine').checked,lang:el('llm-lang').value,allowCon:el('llm-concurrent').checked,unload:el('llm-unload')?el('llm-unload').checked:false};
  localStorage.setItem('grimoire2_llm',JSON.stringify(s));
  api('/api/llm/config/save',{method:'POST',body:s});
}
loadLlmConfig();
el('llm-provider').addEventListener('change',function(){var d=_llmDefaults[this.value];if(d){if(d.url)el('llm-url').value=d.url;if(d.model)el('llm-model').value=d.model;if(this.value==='ollama'||this.value==='lmstudio')el('llm-key').value='';}saveLlmConfig();});
el('llm-url').addEventListener('change',saveLlmConfig);el('llm-model').addEventListener('change',saveLlmConfig);el('llm-key').addEventListener('change',saveLlmConfig);el('llm-sysprompt').addEventListener('change',saveLlmConfig);el('llm-auto-refine').addEventListener('change',saveLlmConfig);el('llm-lang').addEventListener('change',saveLlmConfig);el('llm-concurrent').addEventListener('change',saveLlmConfig);el('llm-unload').addEventListener('change',saveLlmConfig);


function _callLlm(prompt,callback){if(!el('llm-concurrent').checked&&S.comfyuiRunning){toast('ComfyUI正在运行，请等待');callback(null);return;}S.llmRunning=true;var sys=el('llm-sysprompt').value.trim()||'你是一个AI绘画提示词转换器，将标签式提示词转换成自然语言描述。';console.log('📤 发送给LLM的标签:\n'+prompt);api('/api/llm/translate',{method:'POST',body:{prompt:prompt,sysprompt:sys,url:el('llm-url').value,model:el('llm-model').value,key:el('llm-key').value}}).then(function(r){S.llmRunning=false;callback(r.ok?r.text:null);_unloadLLM();});}
el('btn-llm-send').addEventListener('click',function(){var prompt;if(S.posTags.length){var isZh=el('llm-lang').value=='zh',cats={},order=[],pk=S.posTags;for(var i=0;i<pk.length;i++){var t=pk[i],c=t.category||'未分类';if(!cats[c]){cats[c]=[];order.push(c);}cats[c].push(isZh?(t.zh||t.en):t.en);}var parts=[];for(var i=0;i<order.length;i++)parts.push('['+order[i]+'] '+cats[order[i]].join(', '));prompt=parts.join('\n');if(S.negTags.length)prompt+='\n[负面标签] '+genPrompt(S.negTags);}else{prompt=el('prompt-output').value;}if(!prompt.trim()){toast('提示词为空');return;}el('llm-result').textContent='⏳ 生成中...';console.log('📤 AI润色发送:\n'+prompt);S.llmRunning=true;api('/api/llm/translate',{method:'POST',body:{prompt:prompt,sysprompt:el('llm-sysprompt').value.trim()||'你是一个AI绘画提示词转换器',url:el('llm-url').value,model:el('llm-model').value,key:el('llm-key').value}}).then(function(r){S.llmRunning=false;var text=r.ok?r.text:null;if(text){var r2=text;if(S.template)r2=S.template.replace(/{tags}/g,r2);S.llmHistory.unshift(r2);if(S.llmHistory.length>100)S.llmHistory.pop();saveLlmHistory();el('llm-result').textContent=r2;el('llm-result').style.color='var(--text-primary)';}else{el('llm-result').textContent='❌ 请求失败';el('llm-result').style.color='var(--danger)';}_unloadLLM();});});
el('btn-llm-copy').addEventListener('click',function(){var t=el('llm-result').textContent;if(!t.trim()||t.startsWith('❌')||t.startsWith('⏳')){toast('没有可复制的内容');return;}copyText(t);toast('已复制');});
el('btn-export-batch').addEventListener('click',function(){el('modal-export-batch').style.display='';el('export-batch-count').value='50';el('export-batch-count').focus();});
el('btn-export-batch-cancel').addEventListener('click',function(){el('modal-export-batch').style.display='none';});
el('btn-export-batch-confirm').addEventListener('click',function(){var cnt=parseInt(el('export-batch-count').value)||50;if(cnt<1)cnt=1;if(cnt>1000)cnt=1000;var lines=[];for(var n=0;n<cnt;n++){var pk=_genRandomTags();if(pk.length===0){n--;continue;}lines.push(_tagsToPrompt(pk));}var bl=new Blob([lines.join('\n---\n\n')],{type:'text/plain'});var u=URL.createObjectURL(bl);var a=document.createElement('a');a.href=u;a.download='prompts_'+cnt+'组.txt';a.click();URL.revokeObjectURL(u);el('modal-export-batch').style.display='none';toast('已导出 '+cnt+' 组提示词');});
qsa('.modal').forEach(function(m){m.addEventListener('click',function(e){if(e.target===this)this.style.display='none';});});
document.addEventListener('keydown',function(e){
if(e.ctrlKey&&e.key==='k'){e.preventDefault();el('search-input').focus();}
if(e.ctrlKey&&e.key==='z'&&!e.shiftKey){e.preventDefault();if(S.undoIdx>=0){var snap=S.undoStack[S.undoIdx];S.posTags=snap.pos;S.negTags=snap.neg;S.undoIdx--;refreshPanel('positive');refreshPanel('negative');updatePreview();if(!S.isSearching)renderGrid();toast('已撤销');}}
if(e.ctrlKey&&(e.key==='y'||(e.key==='z'&&e.shiftKey))){e.preventDefault();if(S.undoIdx+1<S.undoStack.length){S.undoIdx++;var snap=S.undoStack[S.undoIdx];S.posTags=snap.pos;S.negTags=snap.neg;refreshPanel('positive');refreshPanel('negative');updatePreview();if(!S.isSearching)renderGrid();toast('已重做');}}
});}
function getCuiPrompt(){return el('prompt-output').value;}
function updateQueueUI(){var q=S.comfyuiQueue;var elq=el('comfyui-queue');var elt=el('comfyui-queue-text');var els=el('btn-comfyui-stop');var elc=el('btn-comfyui-clear-queue');if(q.length===0&&!S.comfyuiRunning){elq.style.display='none';}else{elq.style.display='block';var done=q.filter(function(x){return x.done;}).length;var total=q.length;var batchTotal=S._queueBatchTotal||0;var batchText=batchTotal>1?' (第 '+(done+1)+'/'+batchTotal+' 张)':'';elt.textContent='队列: '+done+'/'+total+(S.comfyuiRunning?' ⏳'+batchText:' ✅完成');els.style.display=S.comfyuiRunning?'inline':'none';elc.style.display=q.length>0?'inline':'none';}}
function _execNextQueue(){if(S.comfyuiStopped){S.comfyuiQueue=S.comfyuiQueue.filter(function(x){return x.done;});S.comfyuiRunning=false;S.comfyuiStopped=false;updateQueueUI();el('comfyui-progress').style.display='none';el('comfyui-result').innerHTML='⏹ 已终止';el('comfyui-result').style.color='var(--warning)';toast('队列已终止');if(_cuiWS){try{_cuiWS.close()}catch(e){}_cuiWS=null;}return;}S.comfyuiQueue=S.comfyuiQueue.filter(function(x){return !x.done;});if(S.comfyuiQueue.length===0){S.comfyuiRunning=false;updateQueueUI();el('comfyui-progress').style.display='none';el('comfyui-result').innerHTML='✅ 全部完成';el('comfyui-result').style.color='var(--success)';toast('队列任务全部完成','success');_playNotifSound();_showDesktopNotification('超级无敌魔导书','🎨 所有生图任务已完成！');if(_cuiWS){try{_cuiWS.close()}catch(e){}_cuiWS=null;}return;}S.comfyuiRunning=true;updateQueueUI();var qi=S.comfyuiQueue[0];el('comfyui-progress').style.display='block';el('comfyui-bar').style.width='0%';el('comfyui-result').innerHTML='';qi.totalSteps=parseInt(qi.body.wf_settings&&qi.body.wf_settings.steps)||20;var _clientId='cui_'+Date.now()+'_'+Math.random().toString(36).slice(2,8);qi.body.client_id=_clientId;var _cuiStart=Date.now();api('/api/comfyui/generate',{method:'POST',body:qi.body}).then(function(r){if(r.ok){el('comfyui-result').innerHTML='✅ 已提交 #'+(qi.idx+1)+'，等待出图...';el('comfyui-result').style.color='var(--success)';_connectCuiWS(_clientId,r.prompt_id,_cuiStart,qi,r.comfyui_url);_pollComfyUI(r.prompt_id,_cuiStart,qi);}else{qi.done=true;qi.error=r.error;el('comfyui-result').innerHTML='❌ #'+(qi.idx+1)+' '+(r.error||'发送失败');el('comfyui-result').style.color='var(--danger)';setTimeout(function(){_execNextQueue();},1000);}});}
function _pollComfyUI(promptId,_cuiStart,qi){var maxTries=300;var tries=0;var totalSteps=qi.totalSteps||20;var poll=function(){try{tries++;var elapsed=Math.floor((Date.now()-_cuiStart)/1000);el('comfyui-time').textContent='⏳ '+elapsed+'s';var estStep=Math.min(totalSteps,Math.max(1,Math.round(elapsed/3)));var pct=Math.min(95,Math.round(estStep/totalSteps*100));if(pct>5)el('comfyui-bar').style.width=pct+'%';el('comfyui-progress-text').textContent='#'+qi.idx+' 步 '+estStep+'/'+totalSteps;api('/api/comfyui/result/'+promptId).then(function(r){if(r.status==='completed'){qi.done=true;el('comfyui-bar').style.width='100%';el('comfyui-time').textContent='✅ '+elapsed+'s';el('comfyui-progress-text').textContent='#'+qi.idx+'完成';var imgArea=el('comfyui-gallery-imgs');for(var i=0;i<r.images.length;i++){var img=r.images[i];var wrap=document.createElement('div');wrap.className='gallery-img-wrap';var elm=document.createElement('img');elm.dataset.src=img.url;elm.style.background='var(--bg-tertiary)';elm.onerror=function(){wrap.style.display='none';};_observeGalImg(elm);_galleryImages.unshift({url:img.url,filename:img.filename||'#'+qi.idx,prompt:qi.body.prompt||'',path:'',tags:qi.body.queued_tags||[]});_updateTagImgIndex(qi.body.queued_tags||[],img.url,img.filename||'');_saveGallery();if(img.filename){var _bp=[];try{_bp=JSON.parse(localStorage.getItem('grimoire2_bp')||'[]');}catch(e){}if(_bp.length){var _gi=_galleryImages[0];api('/api/bind/resolve-path',{method:'POST',body:{filename:img.filename,paths:_bp}}).then(function(pr){if(pr&&pr.ok){_gi.path=pr.path;_saveGallery();}});}}elm.addEventListener('click',function(){_openImgPreview(img.url,img.filename||'#'+qi.idx);});var info=document.createElement('div');info.className='gallery-img-info';var lbl=document.createElement('span');lbl.className='gallery-img-label';lbl.textContent='#'+qi.idx;info.appendChild(lbl);wrap.appendChild(elm);wrap.appendChild(info);_addGalleryHeart(wrap,{url:img.url,filename:img.filename||'#'+qi.idx,prompt:qi.body.prompt||''});_addDelBtn(wrap,{url:img.url,filename:img.filename||'#'+qi.idx,prompt:qi.body.prompt||''});imgArea.insertBefore(wrap,imgArea.firstChild);}var total=imgArea.querySelectorAll('.gallery-img-wrap').length;el('gallery-count').textContent=total+' 张';if(elapsed>3){_playNotifSound();_showDesktopNotification('超级无敌魔导书','#'+(qi.idx+1)+' 生成完成 ('+elapsed+'s)');}toast('#'+(qi.idx+1)+' 生成完成 ('+elapsed+'s)','success');setTimeout(function(){_execNextQueue();},500);}else if(r.status==='pending'){if(tries<maxTries){setTimeout(poll,1000);}else{qi.done=true;qi.error='超时';el('comfyui-time').textContent='❌ 超时';el('comfyui-progress-text').textContent='#'+qi.idx+'超时';setTimeout(function(){_execNextQueue();},500);}}else{qi.done=true;qi.error=r.error||'查询失败';el('comfyui-result').innerHTML='❌ #'+(qi.idx+1)+' '+(r.error||'查询失败');el('comfyui-result').style.color='var(--danger)';setTimeout(function(){_execNextQueue();},500);}})}catch(e){console.error('poll error:',e);};};setTimeout(poll,1000);}
var _cuiWS=null;
function _connectCuiWS(clientId,promptId,_cuiStart,qi,cuiUrl){if(_cuiWS){try{_cuiWS.close()}catch(e){}_cuiWS=null;}if(!clientId||!cuiUrl)return;try{var wsUrl=cuiUrl.replace(/\/$/,'').replace(/^http/,'ws')+'/ws?client_id='+clientId;var ws=new WebSocket(wsUrl);ws.onmessage=function(e){try{var msg=JSON.parse(e.data);if(msg.type==='progress'&&msg.data&&msg.data.prompt_id===promptId){var val=msg.data.value||0;var max=msg.data.max||0;if(max>0){var pct=Math.min(95,Math.round(val/max*100));el('comfyui-bar').style.width=pct+'%';var elapsed=Math.floor((Date.now()-_cuiStart)/1000);el('comfyui-time').textContent='⏳ '+elapsed+'s';var steps=parseInt(qi.body.wf_settings&&qi.body.wf_settings.steps)||max;el('comfyui-progress-text').textContent='#'+qi.idx+' 步 '+val+'/'+steps;}}if(msg.type==='executing'&&msg.data&&msg.data.prompt_id===promptId&&msg.data.node){var nid=msg.data.node;if(nid&&nid!==0&&nid!=='0'){var elp=Math.floor((Date.now()-_cuiStart)/1000);el('comfyui-time').textContent='⚡ '+elp+'s';var sm=el('comfyui-progress-text').textContent.match(/#\d+/);el('comfyui-progress-text').textContent=(sm?sm[0]:'#'+qi.idx)+' 节点 '+nid.slice(0,8);}}}catch(ex){}};ws.onclose=function(){};ws.onerror=function(){};_cuiWS=ws;}catch(e){console.error('WS连接失败:',e);}}
function _queueCuiPrompt(prompt,wf,w,h,count){if(!el('llm-concurrent').checked&&S.llmRunning){toast('AI润色进行中，请等待');return;}var over=getModelOverrides();var rs=el('comfyui-rand-seed').checked;var wfs=S.wfSettings[wf]||{};var clipmap=_getClipMapping();var negTpl=S.negTemplateAuto?S.negTemplate:'';var _qTags=S.posTags.map(function(t){return t.en;});for(var n=0;n<count;n++){S.comfyuiQueue.push({idx:S.comfyuiQueue.length,body:{prompt:prompt,workflow:wf,width:w,height:h,overrides:over,rand_seed:rs,wf_settings:wfs,clip_mapping:clipmap,neg_template:negTpl,load_image:S.loadImage||null,queued_tags:_qTags},done:false});}S._queueBatchTotal=count;if(!S.comfyuiRunning)_execNextQueue();updateQueueUI();_saveGenHistory(prompt);}
function _queueWithRefine(prompt,wf,w,h,count){if(el('llm-auto-refine').checked){var raw=_buildRawPrompt(),negPart='',llmInput=raw;if(raw.indexOf('--neg ')>=0)negPart='\n--neg '+raw.split('--neg ')[1];if(S.posTags.length){var isZh=el('llm-lang').value=='zh',cats={},order=[],pk=S.posTags;for(var i=0;i<pk.length;i++){var t=pk[i],c=t.category||'未分类';if(!cats[c]){cats[c]=[];order.push(c);}cats[c].push(isZh?(t.zh||t.en):t.en);}var parts=[];for(var i=0;i<order.length;i++)parts.push('['+order[i]+'] '+cats[order[i]].join(', '));llmInput=parts.join('\n');if(S.negTags.length)llmInput+='\n[负面标签] '+genPrompt(S.negTags);}el('comfyui-result').innerHTML='⏳ AI润色中...';el('comfyui-result').style.color='var(--text-muted)';console.log('📤 生图润色发送:\n'+llmInput);S.llmRunning=true;api('/api/llm/translate',{method:'POST',body:{prompt:llmInput,sysprompt:el('llm-sysprompt').value.trim()||'你是一个AI绘画提示词转换器',url:el('llm-url').value,model:el('llm-model').value,key:el('llm-key').value}}).then(function(r){S.llmRunning=false;var text=r.ok?r.text:null;if(text){prompt=text;if(S.template)prompt=S.template.replace(/{tags}/g,prompt);if(negPart)prompt+=negPart;S.llmHistory.unshift(prompt);if(S.llmHistory.length>100)S.llmHistory.pop();saveLlmHistory();}_queueCuiPrompt(prompt,wf,w,h,count);toast('已添加(已润色) '+count+' 个任务');_unloadLLM();});}else{_queueCuiPrompt(prompt,wf,w,h,count);toast('已添加 '+count+' 个任务到队列');}}

function _genRandomTags(lockedPos){try{if(!S.allData)return[];lockedPos=lockedPos||S.posTags.filter(function(t){return t.locked;});var pk=lockedPos.slice(),used={};for(var i=0;i<pk.length;i++)used[pk[i].en]=true;var _occSP={},_occPG={},_occSC={};for(var i=0;i<lockedPos.length;i++){var lt=lockedPos[i];if(lt.category){_occSC[lt.category+'|'+lt.subcategory]=!0;for(var ci=0;ci<S.allData.categories.length;ci++){var c2=S.allData.categories[ci];if(c2.name===lt.category){if(c2.randomMode==='singlePool')_occSP[c2.name]=!0;for(var si=0;si<c2.subcategories.length;si++){var s2=c2.subcategories[si];if(s2.name===lt.subcategory){if(s2.poolGroup)_occPG[s2.poolGroup]=!0;break;}}break;}}}}var globalMax=parseInt(el('rand-count').value)||10;for(var ci=0;ci<S.allData.categories.length;ci++){var c=S.allData.categories[ci];if(!S.allowNsfw&&(c.name==='NSFW'||c.name==='NSFW标签'))continue;if(S.hidden.categories[c.name])continue;if(c.randomMode==='singlePool'&&!_occSP[c.name]){var allTags=[];for(var si=0;si<c.subcategories.length;si++){var sc=c.subcategories[si];if(S.hidden.subcategories[c.name+'|'+sc.name])continue;var _sl=(S.scLimits[c.name+'|'+sc.name]!==undefined&&S.scLimits[c.name+'|'+sc.name]!==null)?S.scLimits[c.name+'|'+sc.name]:1;if(_sl===0)continue;for(var ti=0;ti<sc.tags.length;ti++){var t=sc.tags[ti];allTags.push({en:t.en,zh:t.zh,category:c.name,subcategory:sc.name});}}var shuffled=allTags.slice();for(var i=shuffled.length-1;i>0;i--){var j=Math.floor(Math.random()*(i+1));var tmp=shuffled[i];shuffled[i]=shuffled[j];shuffled[j]=tmp;}for(var i=0;i<shuffled.length;i++){var t=shuffled[i];if(!used[t.en]){used[t.en]=true;pk.push({en:t.en,zh:t.zh,weight:(S.randWeight?Math.round((Math.random()*0.5+1.0)*10)/10:1.0),category:t.category,subcategory:t.subcategory});break;}}}else if(S.catModes[c.name]==='cat'){var limit=(S.catLimits[c.name]!==undefined&&S.catLimits[c.name]!==null)?S.catLimits[c.name]:3;if(limit===0)continue;var allTags=[];for(var si=0;si<c.subcategories.length;si++){var sc=c.subcategories[si];var scKey=c.name+'|'+sc.name;if(S.hidden.subcategories[scKey])continue;for(var ti=0;ti<sc.tags.length;ti++){var t=sc.tags[ti];allTags.push({en:t.en,zh:t.zh,category:c.name,subcategory:sc.name,scType:sc.type});}}var shuffled=allTags.slice();for(var i=shuffled.length-1;i>0;i--){var j=Math.floor(Math.random()*(i+1));var tmp=shuffled[i];shuffled[i]=shuffled[j];shuffled[j]=tmp;}var picked=0;var pickedSingleSC={};for(var i=0;i<shuffled.length&&picked<limit;i++){var t=shuffled[i];if(!used[t.en]){if(t.scType==='single'&&pickedSingleSC[t.subcategory])continue;used[t.en]=true;pickedSingleSC[t.subcategory]=true;pk.push({en:t.en,zh:t.zh,weight:(S.randWeight?Math.round((Math.random()*0.5+1.0)*10)/10:1.0),category:t.category,subcategory:t.subcategory});picked++;}}}else{var _grp={'_':[]};for(var si=0;si<c.subcategories.length;si++){var sc=c.subcategories[si];var scKey=c.name+'|'+sc.name;if(S.hidden.subcategories[scKey])continue;var _gk=sc.poolGroup||'_';if(!_grp[_gk])_grp[_gk]=[];_grp[_gk].push(sc);}for(var _gk in _grp){if(_occPG[_gk])continue;var _gscs=_grp[_gk];if(_gk==='_'){for(var si=0;si<_gscs.length;si++){var sc=_gscs[si];var scKey=c.name+'|'+sc.name;if(_occSC[scKey]&&sc.type==='single')continue;var limit=(S.scLimits[scKey]!==undefined&&S.scLimits[scKey]!==null)?S.scLimits[scKey]:1;if(sc.type==='single')limit=Math.min(limit,1);if(limit===0)continue;var shuffled=sc.tags.slice();for(var i=shuffled.length-1;i>0;i--){var j=Math.floor(Math.random()*(i+1));var tmp=shuffled[i];shuffled[i]=shuffled[j];shuffled[j]=tmp;}var picked=0;for(var ti=0;ti<shuffled.length&&picked<limit;ti++){var t=shuffled[ti];if(!used[t.en]){used[t.en]=true;pk.push({en:t.en,zh:t.zh,weight:(S.randWeight?Math.round((Math.random()*0.5+1.0)*10)/10:1.0),category:c.name,subcategory:sc.name});picked++;}}}}else{var allTags=[];for(var si=0;si<_gscs.length;si++){var sc=_gscs[si];var scKey=c.name+'|'+sc.name;var _lim=(S.scLimits[scKey]!==undefined&&S.scLimits[scKey]!==null)?S.scLimits[scKey]:1;if(_lim===0)continue;for(var ti=0;ti<sc.tags.length;ti++){var t=sc.tags[ti];allTags.push({en:t.en,zh:t.zh,category:c.name,subcategory:sc.name});}}if(allTags.length===0)continue;var shuffled=allTags.slice();for(var i=shuffled.length-1;i>0;i--){var j=Math.floor(Math.random()*(i+1));var tmp=shuffled[i];shuffled[i]=shuffled[j];shuffled[j]=tmp;}for(var i=0;i<shuffled.length;i++){var t=shuffled[i];if(!used[t.en]){used[t.en]=true;pk.push({en:t.en,zh:t.zh,weight:(S.randWeight?Math.round((Math.random()*0.5+1.0)*10)/10:1.0),category:t.category,subcategory:t.subcategory});break;}}}}}}pk=pk.slice(0,Math.max(1,globalMax));var _noh=!1;for(var i=0;i<pk.length;i++){var _x=pk[i].en.toLowerCase();if(_x.indexOf('no human')>=0){_noh=!0;break;}}if(_noh){var _sk=['发型与发色','五官与表情','服装与配饰','动作姿态','NSFW'];var _hasLockedHuman=lockedPos.some(function(t){return _sk.indexOf(t.category)>=0||(t.category==='人物主体'&&t.subcategory!=='人数与性别');});if(_hasLockedHuman){pk=pk.filter(function(t){return t.en.toLowerCase().indexOf('no human')<0;});}else{pk=pk.filter(function(t){if(_sk.indexOf(t.category)>=0)return !1;if(t.category==='人物主体'&&t.subcategory!=='人数与性别')return !1;return !0;});}}return pk;}catch(e){console.error('_genRandomTags error:',e);toast('随机生成出错: '+e.message);return[];}}
function _tagsToPrompt(pk){var raw=genPrompt(pk);if(S.useQuality&&pk.length>0)raw=QW.join(', ')+', '+raw;if(S.template)raw=S.template.replace(/{tags}/g,raw);return raw;}
function copyText(t){if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).catch(function(){_fallbackCopy(t);});}else{_fallbackCopy(t);}}
function _fallbackCopy(t){var ta=document.createElement('textarea');ta.style.position='fixed';ta.style.left='-9999px';ta.value=t;document.body.appendChild(ta);ta.select();try{document.execCommand('copy');}catch(e){}ta.remove();}
function checkComfyUI(){api('/api/comfyui/status').then(function(r){var dot=el('comfyui-status'),txt=el('comfyui-status-text');if(r.online){dot.style.background='var(--success)';txt.textContent='ComfyUI '+r.url;}else{dot.style.background='var(--danger)';txt.textContent='ComfyUI 未运行';}});}
function loadWorkflows(){api('/api/comfyui/workflows').then(function(list){var sel=el('comfyui-workflow');sel.innerHTML='<option value="">-- 选择工作流 --</option>';for(var i=0;i<list.length;i++){var o=document.createElement('option');o.value=list[i].filename;o.textContent=(list[i].source==='comfyui'?'🌐 ':'⚡ ')+list[i].name;sel.appendChild(o);}var sv=null;try{sv=JSON.parse(localStorage.getItem('grimoire2_ui')||'null');}catch(e){}if(sv&&sv.cuiWf)sel.value=sv.cuiWf;});}
function fetchSize(){var f=el('comfyui-workflow').value;if(!f)return;api('/api/comfyui/workflow-size?file='+encodeURIComponent(f)).then(function(r){if(r.width){el('comfyui-width').value=r.width;el('comfyui-height').value=r.height;saveUiSettings();}});}
function _openResolutionPicker(){var portrait=[{w:512,h:768,l:'2:3'},{w:576,h:768,l:'3:4'},{w:512,h:910,l:'9:16'},{w:768,h:1024,l:'3:4'},{w:832,h:1216,l:'2:3'},{w:768,h:1344,l:'9:16'},{w:640,h:1536,l:'9:21'},{w:1024,h:1280,l:'4:5'},{w:1024,h:1536,l:'2:3'},{w:1080,h:1920,l:'9:16'},{w:1280,h:1707,l:'3:4'},{w:1440,h:2560,l:'9:16 2K'}];var selW=el('comfyui-width');var selH=el('comfyui-height');var cw=parseInt(selW.value)||512,ch=parseInt(selH.value)||512;var html='<div style="font-size:11px;color:var(--text-muted);margin-bottom:10px">当前: <b>'+cw+'×'+ch+'</b></div>';html+='<div style="display:flex;gap:6px;margin-bottom:10px"><button class="mini-btn active" id="res-tab-portrait" onclick="_resSwitchTab(\'portrait\')">📱 竖屏</button><button class="mini-btn" id="res-tab-square" onclick="_resSwitchTab(\'square\')">⬜ 方图</button><button class="mini-btn" id="res-tab-landscape" onclick="_resSwitchTab(\'landscape\')">🖥 横屏</button></div>';html+='<div id="res-grid-container"><div class="resolution-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(100px,1fr));gap:6px">';portrait.forEach(function(r){var act=cw===r.w&&ch===r.h?' active':'';html+='<div class="res-item'+act+'" onclick="el(\'comfyui-width\').value='+r.w+';el(\'comfyui-height\').value='+r.h+';saveUiSettings();el(\'modal-resolution\').style.display=\'none\';toast(\'已设为 '+r.w+'×'+r.h+'\')"><div style="font-weight:600">'+r.w+'×'+r.h+'</div><div style="font-size:9px;color:var(--text-muted)">'+r.l+'</div></div>';});html+='</div></div>';html+='<div style="margin-top:10px;display:flex;gap:6px"><button class="mini-btn" onclick="el(\'modal-resolution\').style.display=\'none\'" style="font-size:11px">关闭</button></div>';el('resolution-picker-body').innerHTML=html;el('modal-resolution').style.display='';}
function _resSwitchTab(tab){['portrait','square','landscape'].forEach(function(t){var btn=el('res-tab-'+t);if(btn)btn.classList.toggle('active',t===tab);});var grid=el('res-grid-container');if(!grid)return;var data={portrait:[{w:512,h:768,l:'2:3'},{w:576,h:768,l:'3:4'},{w:512,h:910,l:'9:16'},{w:768,h:1024,l:'3:4'},{w:832,h:1216,l:'2:3'},{w:768,h:1344,l:'9:16'},{w:640,h:1536,l:'9:21'},{w:720,h:1280,l:'9:16'},{w:1024,h:1280,l:'4:5'},{w:1024,h:1536,l:'2:3'},{w:1080,h:1920,l:'9:16'},{w:1280,h:1707,l:'3:4'},{w:1440,h:2560,l:'9:16 2K'}],landscape:[{w:768,h:512,l:'3:2'},{w:768,h:576,l:'4:3'},{w:910,h:512,l:'16:9'},{w:1024,h:768,l:'4:3'},{w:1216,h:832,l:'3:2'},{w:1344,h:768,l:'16:9'},{w:1536,h:640,l:'21:9'},{w:1280,h:1024,l:'5:4'},{w:1536,h:1024,l:'3:2'},{w:1280,h:720,l:'16:9'},{w:1920,h:1080,l:'16:9'},{w:1707,h:1280,l:'4:3'},{w:2560,h:1440,l:'16:9 2K'}],square:[{w:512,h:512,l:'1:1'},{w:768,h:768,l:'1:1'},{w:1024,h:1024,l:'1:1'},{w:1280,h:1280,l:'1:1'},{w:1536,h:1536,l:'1:1'},{w:2048,h:2048,l:'1:1 2K'}]};var items=data[tab]||[];var html='<div class="resolution-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(100px,1fr));gap:6px">';items.forEach(function(r){var act=parseInt(el('comfyui-width').value)===r.w&&parseInt(el('comfyui-height').value)===r.h?' active':'';html+='<div class="res-item'+act+'" onclick="el(\'comfyui-width\').value='+r.w+';el(\'comfyui-height\').value='+r.h+';saveUiSettings();el(\'modal-resolution\').style.display=\'none\';toast(\'已设为 '+r.w+'×'+r.h+'\')"><div style="font-weight:600">'+r.w+'×'+r.h+'</div><div style="font-size:9px;color:var(--text-muted)">'+r.l+'</div></div>';});html+='</div>';grid.innerHTML=html;}
var S_cuiSel={};
var _ICK={checkpoint:'<span class="svg-icon"><svg viewBox="0 0 24 24"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg></span> Checkpoint',unet:'<span class="svg-icon"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg></span> UNET',clip:'<span class="svg-icon"><svg viewBox="0 0 24 24"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg></span> CLIP',vae:'<span class="svg-icon"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg></span> VAE',dual_clip:'<span class="svg-icon"><svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg></span> DualCLIP',lora:'<span class="svg-icon"><svg viewBox="0 0 24 24"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></span> LoRA'};
var _cachedModels=null;
function _renderModelNodes(info,m){_cachedModels=m;_cachedInfo=info;var div=el('modal-models-body');var html='';for(var i=0;i<info.nodes.length;i++){var nd=info.nodes[i];var list=m[nd.kind]||[];html+='<div style=display:flex;align-items:center;gap:4px;margin-bottom:6px><span style=font-size:11px;white-space:nowrap;min-width:90px>'+(_ICK[nd.kind]||'📦 Model')+'</span><select class=cui-model-sel data-type='+nd.type+' data-key='+nd.key+' style=flex:1;padding:4px 6px;border:1px solid var(--border);border-radius:3px;background:var(--bg-tertiary);color:var(--text-primary);font-size:11px;outline:none>';html+='<option value=\"\">-- '+nd.kind+' --</option>';for(var j=0;j<list.length;j++){var sel=list[j]===nd.default?' selected':'';html+='<option value=\"'+esc(list[j])+'\"'+sel+'>'+esc(list[j])+'</option>';}html+='</select>';if(nd.kind==='lora'){html+='<input class=cui-lora-w data-type='+nd.type+' data-key=strength_model type=number min=0 max=2 step=0.1 value='+(nd.strength||1.0)+' style=width:40px;padding:3px 4px;border:1px solid var(--border);border-radius:3px;background:var(--bg-tertiary);color:var(--text-primary);font-size:11px;text-align:center;outline:none title=模型权重>';html+='<input class=cui-lora-w data-type='+nd.type+' data-key=strength_clip type=number min=0 max=2 step=0.1 value='+(nd.clip_strength||1.0)+' style=width:40px;padding:3px 4px;border:1px solid var(--border);border-radius:3px;background:var(--bg-tertiary);color:var(--text-primary);font-size:11px;text-align:center;outline:none title=CLIP权重>';}html+='</div>';}div.innerHTML=html||'<div style=font-size:11px;color:var(--text-muted)>当前工作流中未检测到模型节点</div>';try{var sv=localStorage.getItem('grimoire2_modelsel');if(sv){var ss=JSON.parse(sv);qsa('.cui-model-sel').forEach(function(s){var t=s.dataset.type;if(ss[t])s.value=ss[t];});qsa('.cui-lora-w').forEach(function(inp){var t=inp.dataset.type;var k=inp.dataset.key;if(ss['_w_'+t+'_'+k])inp.value=ss['_w_'+t+'_'+k];});}}catch(e){}qsa('.cui-model-sel').forEach(function(s){s.addEventListener('change',function(){var ss={};try{ss=JSON.parse(localStorage.getItem('grimoire2_modelsel')||'{}');}catch(e){}ss[this.dataset.type]=this.value;localStorage.setItem('grimoire2_modelsel',JSON.stringify(ss));});});qsa('.cui-lora-w').forEach(function(inp){inp.addEventListener('change',function(){var ss={};try{ss=JSON.parse(localStorage.getItem('grimoire2_modelsel')||'{}');}catch(e){}ss['_w_'+this.dataset.type+'_'+this.dataset.key]=this.value;localStorage.setItem('grimoire2_modelsel',JSON.stringify(ss));});});}
function fetchModels(){var f=el('comfyui-workflow').value;if(!f)return;el('model-search-input').value='';api('/api/comfyui/workflow-info?file='+encodeURIComponent(f)).then(function(info){api('/api/comfyui/models').then(function(m){try{_renderModelNodes(info,m);}catch(e){el('modal-models-body').innerHTML='<div style=font-size:11px;color:var(--danger);padding:20px;text-align:center>渲染错误: '+esc(e.message)+'</div>';}}).catch(function(){_renderModelNodes(info,{});});}).catch(function(e){el('modal-models-body').innerHTML='<span style=font-size:11px;color:var(--danger)>工作流解析失败: '+(e.error||'未知')+'</span>';});}
el('btn-comfyui-models').addEventListener('click',function(){fetchModels();el('modal-models').style.display='';});
// 模型搜索过滤
el('model-search-input').addEventListener('input',function(){var q=this.value.toLowerCase().trim();qsa('.cui-model-sel').forEach(function(sel){var found=false;qsa('option',sel).forEach(function(opt,idx){if(idx===0){opt.style.display='';return;}var match=!q||opt.value.toLowerCase().indexOf(q)>=0;opt.style.display=match?'':'none';if(match)found=true;});sel.closest('[style*="display:flex"]').style.display=found||!q?'':'none';});});
// 工作流切换自动刷新（不重建列表，仅刷新状态）
el('comfyui-workflow').addEventListener('change',function(){checkComfyUI();var _v=this.value;if(_v){api('/api/comfyui/workflow-size?file='+encodeURIComponent(_v)).then(function(r){if(r&&r.width)el('comfyui-width').value=r.width;if(r&&r.height)el('comfyui-height').value=r.height;});}});
el('btn-comfyui-free').addEventListener('click',function(){api('/api/comfyui/free-memory',{method:'POST'}).then(function(r){if(r.ok){toast('🧹 模型已卸载，显存已释放','success');}else{toast('操作失败: '+(r.error||'未知错误'));}}).catch(function(e){toast('操作失败: '+e.message);});});
el('btn-models-close').addEventListener('click',function(){el('modal-models').style.display='none';});
el('btn-gallery-album').addEventListener('click',function(){_openAlbumModal();});
el('btn-gallery-clear').addEventListener('click',function(){var s=parseInt(this.dataset.n||'0')+1;this.dataset.n=s;if(s<5){var c=5-s;this.textContent='🗑 清空到回收站 ('+c+')';this.style.borderColor='var(--danger)';var sl=this;if(sl._t)clearTimeout(sl._t);sl._t=setTimeout(function(){sl.dataset.n='0';sl.textContent='🗑 清空到回收站';sl.style.borderColor='';},5000);}else{this.textContent='🗑 清空到回收站';this.style.borderColor='';this.dataset.n='0';var self=this;var _doClearGallery=function(){var dels=[];var skip=0;var noPath=[];var searchPaths=[];try{searchPaths=JSON.parse(localStorage.getItem('grimoire2_bp')||'[]');}catch(e){}for(var i=0;i<_galleryImages.length;i++){var gi=_galleryImages[i];var inAlbum=false;for(var j=0;j<_albumData.length;j++){for(var k=0;k<_albumData[j].images.length;k++){if(_albumData[j].images[k].url===gi.url){inAlbum=true;break;}}if(inAlbum)break;}if(inAlbum){skip++;continue;}if(gi.path){dels.push(gi.path);}else if(gi.filename&&searchPaths.length){noPath.push(gi.filename);}}var pending=0;var delOk=0;var fnFound=0;var _cleared=false;var _checkDone=function(){if(pending>0||_cleared)return;_cleared=true;el('comfyui-gallery-imgs').innerHTML='';el('gallery-count').textContent='';_galleryImages=[];localStorage.setItem('grimoire2_gallery','[]');api('/api/user/sync',{method:'POST',body:{gallery:[]}});var msg='已清空返图区';if(delOk)msg+='，'+delOk+' 个文件移入回收站';if(fnFound)msg+='，按文件名找到 '+fnFound+' 个文件';if(skip)msg+='，跳过 '+skip+' 张相册内图片';toast(msg);};dels.forEach(function(p){pending++;api('/api/bind/delete',{method:'POST',body:{path:p}}).then(function(r){pending--;if(r&&r.ok)delOk++;_checkDone();}).catch(function(){pending--;_checkDone();});});if(noPath.length){var uniqueFn={};for(var i=0;i<noPath.length;i++)if(noPath[i])uniqueFn[noPath[i]]=true;var fnList=Object.keys(uniqueFn);fnList.forEach(function(fn){pending++;api('/api/bind/delete-by-filename',{method:'POST',body:{filename:fn,paths:searchPaths}}).then(function(r){pending--;if(r&&r.ok)fnFound++;_checkDone();}).catch(function(){pending--;_checkDone();});});}_checkDone();};var tagImgUrls={};for(var si=0;si<_galleryImages.length;si++){var g=_galleryImages[si];for(var en in _tagImgIndex){for(var ti=0;ti<_tagImgIndex[en].length;ti++){if(_tagImgIndex[en][ti].url===g.url&&!_tagImgIndex[en][ti].localUrl){tagImgUrls[g.url]=true;}}}}var tagUrlList=Object.keys(tagImgUrls);var savePending=tagUrlList.length;if(savePending>0){tagUrlList.forEach(function(u){api('/api/tag-img/save',{method:'POST',body:{url:u}}).then(function(r){if(r.ok&&r.localUrl){for(var en in _tagImgIndex){var arr=_tagImgIndex[en];for(var ti=0;ti<arr.length;ti++){if(arr[ti].url===u)arr[ti].localUrl=r.localUrl;}}localStorage.setItem('grimoire2_tagimgs',JSON.stringify(_tagImgIndex));}savePending--;if(savePending===0)_doClearGallery();}).catch(function(){savePending--;if(savePending===0)_doClearGallery();});});}else{_doClearGallery();}}});
el('btn-gallery-refresh').addEventListener('click',function(){if(!_galleryImages.length)return;var seen={};var deduped=[];for(var i=0;i<_galleryImages.length;i++){var gi=_galleryImages[i];var key=gi.filename||gi.url||'';if(key&&!seen[key]){seen[key]=true;deduped.push(gi);}}var removed=_galleryImages.length-deduped.length;if(removed>0){_galleryImages=deduped;_saveGallery();}var ia=el('comfyui-gallery-imgs');ia.innerHTML='';var frag=document.createDocumentFragment();for(var i=0;i<_galleryImages.length;i++){(function(gi){var w=document.createElement('div');w.className='gallery-img-wrap';var im=document.createElement('img');im.dataset.src=gi.url;im.style.background='var(--bg-tertiary)';im.onerror=function(){this.parentElement.style.display='none';};_observeGalImg(im);im.addEventListener('click',function(){_openImgPreview(this.dataset.src||this.src,gi.filename||'');});var inf=document.createElement('div');inf.className='gallery-img-info';var lb=document.createElement('span');lb.className='gallery-img-label';lb.textContent=gi.filename||'';inf.appendChild(lb);w.appendChild(im);w.appendChild(inf);_addGalleryHeart(w,gi);_addDelBtn(w,gi);if(_isImageInActiveAlbum(gi.url,gi.filename))w.style.display='none';frag.appendChild(w);})(_galleryImages[i]);}ia.appendChild(frag);_updateGalleryCount();toast(removed>0?'已去重 '+removed+' 张重复图片，返图已刷新':'返图已刷新');});
// ===== 文件管理器（Output 浏览）=====
var _fmData={tree:{},images:[],curSubdir:'',selected:{}};
function _loadFmTree(){
  var bp=[];try{bp=JSON.parse(localStorage.getItem('grimoire2_bp')||'[]');}catch(e){}
  if(!bp.length||!bp[0]){el('fm-tree').innerHTML='<div style=font-size:10px;color:var(--text-muted);padding:10px>请先填写路径</div>';return;}
  api('/api/bind/subdirs',{method:'POST',body:{paths:bp}}).then(function(r){
    var html='';var firstDir='';
    for(var p in r){
      html+='<div style=font-size:10px;color:var(--text-muted);padding:4px 6px;font-weight:600;border-bottom:1px solid var(--border);margin-bottom:2px>'+esc(p.split('\\').pop()||p)+'</div>';
      var dirs=r[p]||[];
      for(var i=0;i<dirs.length;i++){
        var d=dirs[i];
        if(!firstDir&&d.count>0)firstDir=d.path;
        var act=_fmData.curSubdir===d.path?' background:var(--accent-glow);color:var(--accent)':'';
        var icon=d.root?'📂':'📁';
        html+='<div class=fm-dir data-path="'+esc(d.path)+'" style="cursor:pointer;padding:3px 6px;border-radius:3px;font-size:10px;margin-bottom:1px'+act+'" title="'+d.count+' 张">'+icon+' '+esc(d.name)+' <span style=color:var(--text-muted);font-size:9px>('+d.count+')</span></div>';
      }
    }
    el('fm-tree').innerHTML=html;
    el('fm-tree').querySelectorAll('.fm-dir').forEach(function(el){
      el.addEventListener('click',function(){_fmData.curSubdir=this.dataset.path;_fmData.images=[];_fmData.selected={};_loadFmImages();});
    });
    if(!_fmData.curSubdir&&firstDir){_fmData.curSubdir=firstDir;_loadFmImages();}
    el('fm-info').textContent=_fmData.curSubdir?'当前: '+_fmData.curSubdir:'';
  });
}
function _loadFmImages(){
  var bp=[];try{bp=JSON.parse(localStorage.getItem('grimoire2_bp')||'[]');}catch(e){}
  if(!bp.length||!_fmData.curSubdir){el('fm-grid-wrap').innerHTML='<div style=font-size:10px;color:var(--text-muted);width:100%;text-align:center;padding:40px>请选择目录</div>';return;}
  el('fm-grid-wrap').innerHTML='<div style=font-size:10px;color:var(--text-muted);width:100%;text-align:center;padding:40px>⏳ 加载中...</div>';
  var base=bp[0],rel='';if(_fmData.curSubdir.startsWith(base))rel=_fmData.curSubdir.substring(base.length).replace(/^[\\\/]/,'');
  api('/api/bind/scan',{method:'POST',body:{paths:[base],subfolder:rel}}).then(function(r){
    _fmData.images=r.images||[];_fmData.selected={};_renderFmGrid();
  });
}
function _renderFmGrid(){
  var q=el('bind-file-search').value.trim().toLowerCase();
  var grid=el('fm-grid-wrap');grid.innerHTML='';
  var imgs=_fmData.images;
  if(q)imgs=imgs.filter(function(x){return x.filename.toLowerCase().indexOf(q)>=0;});
  if(!imgs.length){grid.innerHTML='<div style=font-size:10px;color:var(--text-muted);width:100%;text-align:center;padding:40px>无图片</div>';return;}
  for(var i=0;i<imgs.length;i++){
    (function(gi,idx){
      var wrap=document.createElement('div');wrap.style.cssText='width:100px;height:100px;border-radius:4px;overflow:hidden;border:2px solid var(--border);cursor:pointer;position:relative;background:var(--bg-tertiary)';
      var img=document.createElement('img');img.dataset.src=gi.url;img.style.cssText='width:100%;height:100%;object-fit:cover';
      img.onerror=function(){this.parentElement.style.display='none';};
      var obs=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){if(img.dataset.src&&!img.src){img.src=img.dataset.src;}obs.unobserve(img);}});},{rootMargin:'200px'});
      obs.observe(img);
      img.addEventListener('click',function(e){e.stopPropagation();_openImgPreview(gi.url,gi.filename||'');});
      var cb=document.createElement('input');cb.type='checkbox';cb.style.cssText='position:absolute;top:3px;left:3px;z-index:2;cursor:pointer;margin:0';
      cb.checked=!!_fmData.selected[gi.url];
      cb.addEventListener('change',function(){if(this.checked)_fmData.selected[gi.url]=true;else delete _fmData.selected[gi.url];_updateFmToolbar();});
      wrap.appendChild(img);wrap.appendChild(cb);grid.appendChild(wrap);
    })(imgs[i],i);
  }
  _updateFmToolbar();
}
function _updateFmToolbar(){
  var sel=Object.keys(_fmData.selected).length;
  el('fm-info').textContent=(_fmData.curSubdir?'📂 '+_fmData.curSubdir.split('\\').pop()+' | ':'')+_fmData.images.length+' 张'+(sel?' | 已选 '+sel+' 张':'');
}
function _fmLoadImages(urls){
  if(!urls||!urls.length)return;
  // 按 filename 去重（兼容 URL 不同但文件名相同的情况）
  function _getKey(obj){return obj.filename||obj.url||'';}
  // 收集相册已有的 key
  var albumKeys={};for(var j=0;j<_albumData.length;j++){for(var k=0;k<_albumData[j].images.length;k++){albumKeys[_getKey(_albumData[j].images[k])]=true;}}
  // 收集返图区已有的 key
  var existKeys={};for(var j=0;j<_galleryImages.length;j++){existKeys[_getKey(_galleryImages[j])]=true;}
  var added=0,skippedAlbum=0,skippedExist=0;
  for(var i=0;i<urls.length;i++){
    if(!urls[i])continue;
    // 从 _fmData.images 中找到完整数据
    var src=null;for(var k=0;k<_fmData.images.length;k++){if(_fmData.images[k].url===urls[i]){src=_fmData.images[k];break;}}
    if(!src)continue;
    var key=_getKey(src);
    if(albumKeys[key]){skippedAlbum++;continue;}
    if(existKeys[key]){skippedExist++;continue;}
    _galleryImages.push(src);existKeys[key]=true;added++;
  }
  if(!added){var msg='没有新图片需要加载';if(skippedAlbum)msg+=' ('+skippedAlbum+' 张已在相册)';if(skippedExist)msg+=' ('+skippedExist+' 张已在返图区)';toast(msg);return;}
  _saveGallery();
  var ia=el('comfyui-gallery-imgs');ia.innerHTML='';var frag=document.createDocumentFragment();
  for(var i=0;i<_galleryImages.length;i++){(function(gi){
    var w=document.createElement('div');w.className='gallery-img-wrap';var im=document.createElement('img');im.dataset.src=gi.url;im.style.background='var(--bg-tertiary)';
    im.onerror=function(){this.parentElement.style.display='none';};_observeGalImg(im);
    im.addEventListener('click',function(){_openImgPreview(this.dataset.src||this.src,gi.filename||'');});
    var inf=document.createElement('div');inf.className='gallery-img-info';
    var lb=document.createElement('span');lb.className='gallery-img-label';lb.textContent=gi.filename||'';
    inf.appendChild(lb);w.appendChild(im);w.appendChild(inf);_addGalleryHeart(w,gi);_addDelBtn(w,gi);
    if(_isImageInActiveAlbum(gi.url,gi.filename))w.style.display='none';frag.appendChild(w);
  })(_galleryImages[i]);}
  ia.appendChild(frag);_updateGalleryCount();
  var msg='已加载 '+added+' 张新图片到返图区';
  if(skippedAlbum)msg+='，跳过 '+skippedAlbum+' 张（已在相册）';
  if(skippedExist)msg+='，跳过 '+skippedExist+' 张（已在返图区）';
  toast(msg);
}
// 打开/关闭
el('btn-bind-path').addEventListener('click',function(){var bp=[];try{bp=JSON.parse(localStorage.getItem('grimoire2_bp')||'[]');}catch(e){}el('bind-path-1').value=bp[0]||'';el('bind-path-2').value=bp[1]||'';el('bind-file-search').value='';_fmData.curSubdir='';_fmData.images=[];_fmData.selected={};el('modal-bind-path').style.display='';_loadFmTree();});
el('btn-bind-close').addEventListener('click',function(){el('modal-bind-path').style.display='none';});
el('modal-bind-path').addEventListener('click',function(e){if(e.target===this)this.style.display='none';});
el('btn-bind-scan').addEventListener('click',function(){var p1=el('bind-path-1').value.trim();var p2=el('bind-path-2').value.trim();var bp=[];if(p1)bp.push(p1);if(p2)bp.push(p2);localStorage.setItem('grimoire2_bp',JSON.stringify(bp));if(!bp.length){toast('请填写路径');return;}_fmData.curSubdir='';_loadFmTree();});
el('btn-fm-load').addEventListener('click',function(){var sel=Object.keys(_fmData.selected);if(!sel.length){toast('请先勾选要加载的图片');return;}_fmLoadImages(sel);});
el('btn-fm-load-all').addEventListener('click',function(){_fmLoadImages(_fmData.images.map(function(x){return x.url;}));});
el('bind-file-search').addEventListener('input',function(){_renderFmGrid();});
// 全部预览
el('btn-gallery-view-all').addEventListener('click',function(){if(!_galleryImages.length){toast('暂无返图');return;}el('gallery-all-count').textContent='('+_galleryImages.length+' 张)';var grid=el('gallery-all-grid');grid.innerHTML='';for(var i=0;i<_galleryImages.length;i++){var gi=_galleryImages[i];var wrap=document.createElement('div');wrap.className='gallery-img-wrap';wrap.style.position='relative';wrap.style.display='inline-block';wrap.style.height='auto';var img=document.createElement('img');img.dataset.src=gi.url;img.style.cssText='height:280px;width:auto;border-radius:6px;cursor:pointer;object-fit:cover;background:var(--bg-tertiary)';img.title=gi.filename||'';img.onerror=function(){this.parentElement.style.display='none';};_observeGalImg(img);img.addEventListener('click',function(){_openImgPreview(gi.url,gi.filename||'');});wrap.appendChild(img);_addGalleryHeart(wrap,gi);_addDelBtn(wrap,gi);if(_isImageInActiveAlbum(gi.url,gi.filename))wrap.style.display='none';grid.appendChild(wrap);}el('modal-gallery-all').style.display='';});
el('btn-gallery-all-close').addEventListener('click',function(){el('modal-gallery-all').style.display='none';});
el('modal-gallery-all').addEventListener('click',function(e){if(e.target===this)this.style.display='none';});
// ===== 工作流参数设置（动态节点渲染）=====
S.wfSettings={};try{var _wfs_=localStorage.getItem('grimoire2_wfsettings');if(_wfs_)S.wfSettings=JSON.parse(_wfs_);}catch(e){S.wfSettings={};}
function _saveWfSettings(){localStorage.setItem('grimoire2_wfsettings',JSON.stringify(S.wfSettings));_syncSave({wfsettings:1});}
function _renderWfWidget(nid,key,val,w,ovr){
  var v=ovr!==undefined?ovr:val,t=w&&w.type||'',opts=w&&w.opts||[],vs=String(v!==null&&v!==undefined?v:'');
  if(t==='COMBO'||opts.length){if(!opts.length&&v!==null&&v!=='')opts=[vs];var h='<select data-nid="'+nid+'" data-key="'+key+'" style=width:100%;padding:2px 4px;border:1px solid var(--border);border-radius:3px;background:var(--bg-primary);color:var(--text-primary);font-size:10px;outline:none>';h+='<option value="">--</option>';for(var i=0;i<opts.length;i++){var sel=opts[i]===vs?' selected':'';h+='<option value="'+esc(opts[i])+'"'+sel+'>'+esc(opts[i])+'</option>';}h+='</select>';return h;}
  if(t==='BOOLEAN')return '<input type=checkbox data-nid="'+nid+'" data-key="'+key+'"'+(v?' checked':'')+'>';
  var isNum=typeof v==='number'||(typeof v==='string'&&/^-?\d+(\.\d+)?$/.test(v));
  var a=isNum?'type=number':'type=text';
  a+=' style=width:100%;padding:2px 4px;border:1px solid var(--border);border-radius:3px;background:var(--bg-primary);color:var(--text-primary);font-size:10px;outline:none';
  if(isNum&&w&&w.min!==undefined)a+=' min='+w.min;if(isNum&&w&&w.max!==undefined)a+=' max='+w.max;if(isNum&&w&&w.step!==undefined)a+=' step='+w.step;
  return '<input '+a+' data-nid="'+nid+'" data-key="'+key+'" value="'+esc(vs)+'">';
}
el('btn-comfyui-settings').addEventListener('click',function(){
  var f=el('comfyui-workflow').value;if(!f){toast('请先选择工作流');return;}
  el('wf-settings-wf-name').textContent=el('comfyui-workflow').selectedOptions[0].textContent||f;
  el('wf-settings-body').innerHTML='<div style=text-align:center;padding:20px;color:var(--text-muted)>⏳ 读取中...</div>';
  el('modal-wf-settings').style.display='';
  api('/api/comfyui/workflow-params?file='+encodeURIComponent(f)).then(function(p){
    var nodes=p&&p.nodes||{};var nids=Object.keys(nodes);
    if(!nids.length){el('wf-settings-body').innerHTML='<div style=color:var(--text-muted);font-size:12px;text-align:center;padding:30px>该工作流没有可编辑参数节点</div>';return;}
    // 自动迁移旧版平铺格式到新版按节点格式
    var old=S.wfSettings[f]||{};
    var ovrs={};
    if(nids.length){
      var isNew=false;for(var k in old){if(nids.indexOf(k)>=0){isNew=true;break;}}
      if(isNew){ovrs=old;}else{
        // 旧版格式：按 widget key 匹配到对应节点
        for(var ni=0;ni<nids.length;ni++){
          var nid=nids[ni],nd=nodes[nid],wkeys=Object.keys(nd.widgets);
          var no={};var matched=false;
          for(var wi=0;wi<wkeys.length;wi++){
            var wk=wkeys[wi];
            if(wk in old){no[wk]=old[wk];matched=true;}
          }
          if(matched){ovrs[nid]=no;}
        }
        if(Object.keys(ovrs).length){S.wfSettings[f]=ovrs;_saveWfSettings();}
      }
    }
    var html='<div style=display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px>';
    for(var ni=0;ni<nids.length;ni++){
      var nid=nids[ni],nd=nodes[nid],wkeys=Object.keys(nd.widgets);
      html+='<div style=border:1px solid var(--border);border-radius:6px;overflow:hidden;background:var(--bg-secondary)><div style=padding:5px 8px;background:var(--accent-glow);font-size:10px;font-weight:600;color:var(--accent);border-bottom:1px solid var(--border)><span style=font-size:8px;color:var(--text-muted);font-weight:normal>['+esc(nid)+']</span> '+esc(nd.title||nd.class_type)+'</div><div style=padding:6px;display:grid;grid-template-columns:1fr 1fr;gap:4px>';
      for(var wi=0;wi<wkeys.length;wi++){
        var wk=wkeys[wi],wv=nd.widgets[wk],ov=ovrs[nid]&&ovrs[nid][wk];
        html+='<div><div style=font-size:8px;color:var(--text-muted);margin-bottom:1px>'+esc(wk)+'</div>'+_renderWfWidget(nid,wk,wv.value,wv,ov)+'</div>';
      }
      html+='</div></div>';
    }
    html+='</div>';
    el('wf-settings-body').innerHTML=html;
  });
});
el('btn-wf-settings-apply').addEventListener('click',function(){
  var f=el('comfyui-workflow').value;if(!f)return;
  var inputs=el('wf-settings-body').querySelectorAll('[data-nid][data-key]');
  var ovrs={};
  for(var ii=0;ii<inputs.length;ii++){
    var inp=inputs[ii],nid=inp.dataset.nid,key=inp.dataset.key;
    if(!nid||!key)continue;
    if(!ovrs[nid])ovrs[nid]={};
    if(inp.type==='checkbox')ovrs[nid][key]=inp.checked;
    else if(inp.type==='number'){var nv=parseFloat(inp.value);ovrs[nid][key]=isNaN(nv)?inp.value:nv;}
    else ovrs[nid][key]=inp.value;
  }
  if(!Object.keys(ovrs).length){toast('没有可保存的参数');return;}
  S.wfSettings[f]=ovrs;_saveWfSettings();
  el('modal-wf-settings').style.display='none';
  toast('⚙ 参数已保存，下次生图生效');
});
el('btn-wf-settings-refresh').addEventListener('click',function(){el('btn-comfyui-settings').click();});
// ===== CLIP正负节点绑定（弹窗模式） =====
S.clipMaps={};try{var _cm_=localStorage.getItem('grimoire2_clipmaps');if(_cm_)S.clipMaps=JSON.parse(_cm_);}catch(e){S.clipMaps={};}
function _saveClipMaps(){localStorage.setItem('grimoire2_clipmaps',JSON.stringify(S.clipMaps));_syncSave({clipmaps:1});}
function _loadClipNodes(fname){
  el('clip-pos').innerHTML='<option value="">自动</option>';el('clip-neg').innerHTML='<option value="">自动</option>';
  if(!fname)return;
  api('/api/comfyui/clip-nodes?file='+encodeURIComponent(fname)).then(function(r){
    var nodes=r.nodes||[];if(nodes.length<2)return;
    var posSel=el('clip-pos'),negSel=el('clip-neg');
    for(var i=0;i<nodes.length;i++){var n=nodes[i];var lbl='节点'+n.id+(n.title?' ('+n.title+')':'')+(n.text_preview?' ['+n.text_preview+']':'');posSel.innerHTML+='<option value='+n.id+'>'+esc(lbl)+'</option>';negSel.innerHTML+='<option value='+n.id+'>'+esc(lbl)+'</option>';}
    var map=S.clipMaps[fname];
    if(map){if(map.pos)posSel.value=map.pos;if(map.neg)negSel.value=map.neg;}
  });
}
el('btn-comfyui-clipbind').addEventListener('click',function(){
  var f=el('comfyui-workflow').value;if(!f){toast('请先选择工作流');return;}
  el('clipbind-wf-name').textContent='当前工作流: '+el('comfyui-workflow').selectedOptions[0].textContent;
  el('modal-clipbind').style.display='';_loadClipNodes(f);
});
el('btn-clipbind-save').addEventListener('click',function(e){
  try{e.preventDefault();var f=el('comfyui-workflow').value;if(!f)return;
  var pos=el('clip-pos').value,neg=el('clip-neg').value;
  S.clipMaps[f]={pos:pos,neg:neg};_saveClipMaps();
  el('modal-clipbind').style.display='none';toast('💾 正负节点绑定已保存');
  }catch(err){console.error('clipbind-save error:',err);toast('保存失败');}
});
function _getClipMapping(){var f=el('comfyui-workflow').value;return S.clipMaps[f]||{};}

// ===== ComfyUI端口设置 =====
el('btn-comfyui-conn').addEventListener('click',function(){
  el('modal-conn').style.display='';
  el('conn-url').value=S.cuiUrl||'http://127.0.0.1:8188';
  el('conn-result').innerHTML='';
});
el('btn-conn-test').addEventListener('click',function(){
  var u=el('conn-url').value.trim();if(!u)return;
  el('conn-result').innerHTML='⏳ 测试中...';el('conn-result').style.color='var(--text-muted)';
  api('/api/comfyui/test-conn',{method:'POST',body:{url:u}}).then(function(r){
    if(r.ok){el('conn-result').innerHTML='✅ 连接成功';el('conn-result').style.color='var(--success)';}
    else{el('conn-result').innerHTML='❌ '+(r.error||'连接失败');el('conn-result').style.color='var(--danger)';}
  });
});
el('btn-conn-save').addEventListener('click',function(){
  var u=el('conn-url').value.trim();if(!u)return;
  S.cuiUrl=u;localStorage.setItem('grimoire2_cuiUrl',u);
  api('/api/comfyui/set-url',{method:'POST',body:{url:u}}).then(function(r){
    el('modal-conn').style.display='none';checkComfyUI();toast('🌐 端口已更新');
  });
});
(function(){
  try{var _cu=localStorage.getItem('grimoire2_cuiUrl');if(_cu){S.cuiUrl=_cu;api('/api/comfyui/set-url',{method:'POST',body:{url:_cu}});}
  else{api('/api/comfyui/status').then(function(r){if(r.online)S.cuiUrl=r.url;});}
}catch(e){}}());
var _llmHistoryPage=0,_llmHistoryPageSize=20;
function _renderLlmHistory(page){
  if(page===undefined)page=_llmHistoryPage;else _llmHistoryPage=page;
  var total=S.llmHistory.length;
  var totalPages=Math.max(1,Math.ceil(total/_llmHistoryPageSize));
  if(_llmHistoryPage>=totalPages)_llmHistoryPage=totalPages-1;
  if(_llmHistoryPage<0)_llmHistoryPage=0;
  page=_llmHistoryPage;
  var start=page*_llmHistoryPageSize;
  var end=Math.min(start+_llmHistoryPageSize,total);
  el('llm-history-count').textContent='共 '+total+' 条';
  function _renderPager(pid){
    var pager=el(pid);
    var h='';
    h+='<button class=llm-page-btn data-page=0'+(page===0?' disabled':'')+' title=首页>«</button>';
    h+='<button class=llm-page-btn data-page='+(page-1)+(page===0?' disabled':'')+' title=上一页>‹</button>';
    h+='<span style=color:var(--text-secondary);min-width:80px;text-align:center>'+(page+1)+' / '+totalPages+'</span>';
    h+='<button class=llm-page-btn data-page='+(page+1)+(page>=totalPages-1?' disabled':'')+' title=下一页>›</button>';
    h+='<button class=llm-page-btn data-page='+(totalPages-1)+(page>=totalPages-1?' disabled':'')+' title=末页>»</button>';
    h+='<select class=llm-page-size style=margin-left:12px;padding:2px 4px;border:1px solid var(--border);border-radius:3px;background:var(--bg-tertiary);color:var(--text-primary);font-size:11px;outline:none>';
    [10,20,50,100].forEach(function(s){h+='<option value='+s+(s===_llmHistoryPageSize?' selected':'')+'>每页'+s+'条</option>';});
    h+='</select>';
    pager.innerHTML=h;
    qsa('.llm-page-btn',pager).forEach(function(b){
      b.addEventListener('click',function(){if(this.disabled)return;_renderLlmHistory(parseInt(this.dataset.page));});
    });
    qs('.llm-page-size',pager).addEventListener('change',function(){
      _llmHistoryPageSize=parseInt(this.value);_llmHistoryPage=0;_renderLlmHistory(0);
    });
  }
  _renderPager('llm-history-pager-top');
  _renderPager('llm-history-pager-bottom');
  var list=el('llm-history-list');
  if(total===0){
    list.innerHTML='<div style=padding:20px;text-align:center;font-size:11px;color:var(--text-muted)>暂无润色记录</div>';
    return;
  }
  var html='';
  for(var i=start;i<end;i++){
    var t=S.llmHistory[i];
    var disp=t.length>120?t.substring(0,120)+'...':t;
    html+='<div class=llm-hist-item style=display:flex;align-items:flex-start;gap:6px;padding:6px 8px;border-bottom:1px solid var(--border);font-size:11px;color:var(--text-secondary);word-break:break-all;line-height:1.4>';
    html+='<span class=llm-hist-text style=flex:1;cursor:pointer title=点击复制全部>'+esc(disp)+'</span>';
    html+='<button class=llm-hist-copy data-idx='+i+' style=flex-shrink:0;padding:2px 6px;border:1px solid var(--border);border-radius:3px;background:var(--bg-tertiary);color:var(--text-muted);cursor:pointer;font-size:10px;white-space:nowrap title=复制本条>📋</button>';
    html+='<button class=llm-hist-send data-idx='+i+' style=flex-shrink:0;padding:2px 8px;border:1px solid var(--accent);border-radius:3px;background:var(--bg-tertiary);color:var(--accent);cursor:pointer;font-size:10px;white-space:nowrap title=发送到ComfyUI生图>🚀</button>';
    html+='</div>';
  }
  list.innerHTML=html;
  qsa('.llm-hist-text',list).forEach(function(sp){sp.addEventListener('click',function(){
    var idx=parseInt(this.parentElement.querySelector('.llm-hist-send').dataset.idx);
    copyText(S.llmHistory[idx]);toast('已复制');
  });});
  qsa('.llm-hist-copy',list).forEach(function(b){b.addEventListener('click',function(e){
    e.stopPropagation();copyText(S.llmHistory[parseInt(this.dataset.idx)]);toast('已复制');
  });});
  qsa('.llm-hist-send',list).forEach(function(it){it.addEventListener('click',function(e){
    e.stopPropagation();try{var idx=parseInt(this.dataset.idx);var prompt=S.llmHistory[idx];if(!prompt){toast('记录无效');return;}var wf=el('comfyui-workflow').value;if(!wf){toast('请先选择工作流');return;}var w=parseInt(el('comfyui-width').value)||null;var h=parseInt(el('comfyui-height').value)||null;var over=getModelOverrides();var rs=el('comfyui-rand-seed').checked;S.comfyuiStopped=false;S.comfyuiQueue.push({idx:S.comfyuiQueue.length,body:{prompt:prompt,workflow:wf,width:w,height:h,overrides:over,rand_seed:rs,neg_template:(S.negTemplateAuto?S.negTemplate:''),load_image:S.loadImage||null},done:false});_saveGenHistory(prompt);var _u=function(){var q=S.comfyuiQueue;var elq=el('comfyui-queue');var elt=el('comfyui-queue-text');var els=el('btn-comfyui-stop');var elc=el('btn-comfyui-clear-queue');if(q.length===0&&!S.comfyuiRunning){elq.style.display='none';}else{elq.style.display='block';var done=q.filter(function(x){return x.done;}).length;var total=q.length;elt.textContent='队列: '+done+'/'+total+(S.comfyuiRunning?'生成中':'完成');els.style.display=S.comfyuiRunning?'inline':'none';elc.style.display=q.length>0?'inline':'none';}};if(!S.comfyuiRunning){S.comfyuiRunning=true;_u();var qi=S.comfyuiQueue[S.comfyuiQueue.length-1];el('comfyui-progress').style.display='block';el('comfyui-bar').style.width='0%';el('comfyui-result').innerHTML='';var _cuiStart=Date.now();api('/api/comfyui/generate',{method:'POST',body:qi.body}).then(function(r){if(r.ok){el('comfyui-result').innerHTML='已提交，等待出图...';el('comfyui-result').style.color='var(--success)';_pollComfyUI(r.prompt_id,_cuiStart,qi);}else{qi.done=true;qi.error=r.error;el('comfyui-result').innerHTML='发送失败';el('comfyui-result').style.color='var(--danger)';setTimeout(function(){_execNextQueue();},1000);}});}else{_u();}el('modal-llm-history').style.display='none';toast('已发送润色记录到队列');}catch(err){toast('发送失败: '+err.message);}});});
}
el('btn-llm-history').addEventListener('click',function(){_renderLlmHistory(0);el('modal-llm-history').style.display='';});
el('btn-llm-history-close').addEventListener('click',function(){el('modal-llm-history').style.display='none';});
el('btn-llm-history-clear').addEventListener('click',function(){S.llmHistory=[];saveLlmHistory();_renderLlmHistory();toast('已清空');});
// ===== 润色预设 =====
function _getLlmPresets(){try{return JSON.parse(localStorage.getItem('grimoire2_llm_presets')||'[]');}catch(e){return[];}}
function _saveLlmPresets(list){localStorage.setItem('grimoire2_llm_presets',JSON.stringify(list));api('/api/llm/presets/save',{method:'POST',body:list});}
// 首次加载注入默认预设，并从服务端同步
(function(){
  var seedVer=localStorage.getItem('grimoire2_llm_presets_seeded');
  if(seedVer!=='2'){
  localStorage.removeItem('grimoire2_llm_presets');
  _saveLlmPresets([
    {name:'电影级提示词导演',sys:'# 角色\n你是电影级AI绘画提示词导演，专精于将分类标签转化为极具画面感和专业质感的自然语言提示词。\n\n# 输入格式\n用户输入按类别分组，每行格式为 [分类名] 标签1, 标签2, ...\n你需要理解每个标签在对应分类下的含义：\n- 人物主体：人数性别职业身份\n- 发型与发色：发型样式和颜色\n- 五官与表情：面部特征和神态\n- 服装与配饰：穿着和配饰\n- 动作姿态：姿势和动态\n- 场景与背景：地点和环境\n- 艺术风格：视觉流派\n- 画质与渲染：画面质量\n- 构图与视角：镜头机位和构图方式\n- 色彩与氛围：色调和情绪\n\n# 输出要求\n将用户输入的所有分类标签融合成一段完整流畅的提示词，按以下维度结构化呈现：\n- 具体场景：描述画面在什么地方、谁、在做什么\n- 美学风格：指定艺术风格、视觉流派\n- 材质细节：描述关键物体的表面质感\n- 空间结构：描述构图、景深层次、前景中景背景的布局\n- 光线设计：明确主光源方向、光质软硬、光比反差\n- 色彩影调：描述整体色调倾向和画面情绪\n\n# 镜头参数摘要\n在提示词末尾添加：\n【镜头：焦距_光圈_景深_对焦位置_背景处理_适合原因】\n\n# 核心原则\n- 不要问我问题，不要写分镜，不要写时间轴\n- 不要只用高级/好看/震撼这类空洞形容词，要写具体的材质、光线、色彩、空间、镜头和景深\n- 保留所有标签内容，不遗漏、不凭空添加\n- 中文标签直接使用\n- 完整一段，250字左右'},
    {name:'电影级导演 (英文版)',sys:'# Role\nYou are a cinematic AI art prompt director. Transform categorized tags into vivid, professional natural language prompts ready for Stable Diffusion / ComfyUI.\n\n# Input Format\nThe user provides tags grouped by category, one line per category:\n[Category] tag1, tag2, ...\n\nUnderstand each tag in its category context:\n- 人物主体: character count/gender/role\n- 发型与发色: hairstyle & hair color\n- 五官与表情: facial features & expression\n- 服装与配饰: clothing & accessories\n- 动作姿态: pose & movement\n- 场景与背景: location & environment\n- 艺术风格: art style & genre\n- 画质与渲染: image quality\n- 构图与视角: camera angle & composition\n- 色彩与氛围: color palette & mood\n\n# Output Structure\nWeave ALL categorized tags into a single flowing paragraph:\n- Concrete Scene: Where, who, doing what\n- Aesthetic Style: Art movement / visual genre\n- Material & Texture: Surface qualities of key objects\n- Spatial Composition: Framing, depth layers\n- Lighting Design: Key light direction, quality (hard/soft)\n- Color & Tone: Overall palette and mood\n\n# Camera Spec Summary\nAppend: [Camera: focal length_aperture_DOF_focus point_background treatment_reason]\n\n# Core Rules\n- Do NOT ask questions, write storyboards, or timelines\n- Be specific about materials, light, color, space, lens, depth — NOT vague buzzwords\n- Output concrete visual descriptions directly usable by AI image tools\n- Preserve ALL input tags — do not omit, do not fabricate\n- Output in ENGLISH only, single paragraph, ~100 words'},
    {name:'通用润色',sys:'你是一个AI绘画提示词转换器。将用户输入的标签式提示词转换成一段通顺的自然语言描述，保留所有关键元素。'},
    {name:'诗意描写',sys:'你是一个富有诗意的绘画描述者。将标签提示词转化为优美、富有画面感的文学性描述，使用生动的比喻和细腻的形容词，营造独特的氛围感。'},
    {name:'场景叙事',sys:'你是一个场景构建师。将标签转化为一段沉浸式的场景描述，像电影镜头一样描述画面中的光线、构图、氛围、人物位置和互动关系。'},
    {name:'角色刻画',sys:'你是一个角色设计师。重点描述人物的外貌特征、表情神态、服装细节、姿态动作和气质风格，将标签转化为生动的角色肖像描述。'},
    {name:'简洁直白',sys:'你是一个精炼的提示词优化器。用最简洁的自然语言重写标签提示词，去除冗余，保留核心信息，控制在50词以内。'}
  ]);
  localStorage.setItem('grimoire2_llm_presets_seeded','2');
  }
})();
// 从服务端同步预设（手机/桌面共享）
(function(){
  api('/api/llm/presets').then(function(srv){
    if(!srv||!srv.length)return;
    var local=_getLlmPresets();
    var merged={};
    for(var i=0;i<srv.length;i++)merged[srv[i].name]=srv[i];
    for(var i=0;i<local.length;i++)merged[local[i].name]=local[i];
    var result=Object.values(merged);
    _saveLlmPresets(result);
  });
})();
el('btn-llm-save-preset').addEventListener('click',function(){
  var nm=prompt('预设名称:');
  if(!nm)return;
  var cfg={sys:el('llm-sysprompt').value};
  var list=_getLlmPresets();
  list=list.filter(function(x){return x.name!==nm;});
  cfg.name=nm;list.push(cfg);
  _saveLlmPresets(list);toast('已保存: '+nm);
});
function _renderLlmPresets(){
  var list=_getLlmPresets();
  var div=el('llm-presets-list');
  if(list.length===0){div.innerHTML='<div style=padding:20px;text-align:center;font-size:11px;color:var(--text-muted)>暂无保存的预设</div>';return;}
  var html='';
  for(var i=0;i<list.length;i++){
    var p=list[i];var si=p.sys?p.sys.substring(0,60)+(p.sys.length>60?'...':''):'(空系统指令)';
    html+='<div class=llm-preset-item style=display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--border);font-size:11px>';
    html+='<button class=llm-preset-load data-idx='+i+' style=flex-shrink:0;padding:2px 10px;border:1px solid var(--accent);border-radius:3px;background:none;color:var(--accent);cursor:pointer;font-size:10px;white-space:nowrap>加载</button>';
    html+='<div style=flex:1;min-width:0><div style=font-weight:600;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap>'+esc(p.name)+'</div><div style=font-size:10px;color:var(--text-muted);margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap>'+esc(si)+'</div></div>';
    html+='<button class="llm-preset-del" data-idx="'+i+'" data-name="'+esc(p.name)+'" style="flex-shrink:0;border:none;background:none;color:var(--text-muted);cursor:pointer;font-size:12px" title="连点3次删除">🗑</button>';
    html+='</div>';
  }
  div.innerHTML=html;
  qsa('.llm-preset-load',div).forEach(function(b){b.addEventListener('click',function(e){
    e.stopPropagation();
    var p=list[parseInt(this.dataset.idx)];
    el('llm-sysprompt').value=p.sys||'';
    localStorage.setItem('grimoire2_llm',JSON.stringify({prov:el('llm-provider').value,url:el('llm-url').value,model:el('llm-model').value,key:el('llm-key').value,sys:el('llm-sysprompt').value,auto:el('llm-auto-refine').checked,lang:el('llm-lang').value,allowCon:el('llm-concurrent').checked}));
    api('/api/llm/config/save',{method:'POST',body:{prov:el('llm-provider').value,url:el('llm-url').value,model:el('llm-model').value,key:el('llm-key').value,sys:el('llm-sysprompt').value,auto:el('llm-auto-refine').checked,lang:el('llm-lang').value,allowCon:el('llm-concurrent').checked}});
    el('modal-llm-presets').style.display='none';
    toast('已加载: '+p.name);
  });});
  qsa('.llm-preset-del',div).forEach(function(b){b.addEventListener('click',function(e){
    e.stopPropagation();
    var s=parseInt(this.dataset.strike||'0');s++;this.dataset.strike=s;
    if(s<3){
      var r=3-s;this.textContent=s;this.style.color='var(--danger)';this.style.fontSize='11px';
      if(this._t)clearTimeout(this._t);
      this._t=setTimeout(function(){b.dataset.strike='0';b.textContent='🗑';b.style.color='';b.style.fontSize='12px';},3000);
    }else{
      this.style.color='';
      var list=_getLlmPresets();
      list=list.filter(function(x,i){return i!==parseInt(b.dataset.idx);});
      _saveLlmPresets(list);_renderLlmPresets();toast('已删除');
    }
  });});
}
el('btn-llm-load-preset').addEventListener('click',function(){_renderLlmPresets();el('modal-llm-presets').style.display='';});
el('btn-llm-presets-close').addEventListener('click',function(){el('modal-llm-presets').style.display='none';});
function getModelOverrides(){var o={};qsa('.cui-model-sel').forEach(function(s){var v=s.value;if(!v)return;var t=s.dataset.type;if(!o[t])o[t]={};o[t][s.dataset.key]=v;});qsa('.cui-lora-w').forEach(function(inp){var t=inp.dataset.type;if(!o[t])o[t]={};o[t][inp.dataset.key]=parseFloat(inp.value)||1.0;});return o;}

// ===== 大图预览 + 虚拟滚动(懒加载) =====
// 全局 IntersectionObserver 实现 gallery 图片懒加载
var _galLazyObs=null;
function _initGalLazyObs(){if(_galLazyObs)return;_galLazyObs=new IntersectionObserver(function(entries){entries.forEach(function(e){if(e.isIntersecting){var img=e.target;if(img.dataset.src&&!img.src){img.src=img.dataset.src;}_galLazyObs.unobserve(img);}});},{rootMargin:'400px'});}
function _observeGalImg(img){if(!_galLazyObs)_initGalLazyObs();if(img.dataset.src)_galLazyObs.observe(img);}
_initGalLazyObs();
var _galleryImages=[];  // [{url,filename}]
function _saveGallery(){localStorage.setItem('grimoire2_gallery',JSON.stringify(_galleryImages));_syncSave({gallery:1});}
function _loadGallery(){
  try{var d=JSON.parse(localStorage.getItem('grimoire2_gallery')||'[]');_galleryImages=d||[];
    if(_galleryImages.length){
      var imgArea=el('comfyui-gallery-imgs');imgArea.innerHTML='';
      var frag=document.createDocumentFragment();
      for(var i=0;i<_galleryImages.length;i++){
        var gi=_galleryImages[i];
        var fn=gi.filename||'';
        var wrap=document.createElement('div');wrap.className='gallery-img-wrap';
        var elm=document.createElement('img');elm.dataset.src=gi.url;elm.style.background='var(--bg-tertiary)';
        elm.onerror=function(){this.parentElement.style.display='none';};_observeGalImg(elm);
        elm.addEventListener('click',(function(u,f){return function(){_openImgPreview(u||this.src,f);};})(gi.url,fn));
        var info=document.createElement('div');info.className='gallery-img-info';
        var lbl=document.createElement('span');lbl.className='gallery-img-label';lbl.textContent=fn;
        info.appendChild(lbl);wrap.appendChild(elm);wrap.appendChild(info);
        _addGalleryHeart(wrap,gi);
        _addDelBtn(wrap,gi);
        if(_isImageInActiveAlbum(gi.url,gi.filename))wrap.style.display='none';
        frag.appendChild(wrap);
      }
      imgArea.appendChild(frag);
      _updateGalleryCount();
    }
  }catch(e){_galleryImages=[];}
}
var _previewState={index:0,scale:1,url:'',panX:0,panY:0,dragging:false,startX:0,startY:0,startPanX:0,startPanY:0,natW:600,natH:600};
var _previewImageData=null;
var _previewAlbum=null;
var _importMode=0;
function _openImgPreview(url,label){
  var idx=0;for(var i=0;i<_galleryImages.length;i++){if(_galleryImages[i].url===url){idx=i;break;}}
  _previewState.index=idx;_previewState.scale=1;_previewState.panX=0;_previewState.panY=0;
  _previewImageData=_galleryImages[idx]||null;_previewAlbum=null;
  _loadPreviewImage(url);
  el('img-preview-modal').classList.add('active');_updatePreviewNav();
  var gi=_galleryImages[idx];
  var raw=gi.prompt||'';
  if(raw){var ni=raw.indexOf('\n--neg ');if(ni<0)ni=raw.indexOf('--neg ');el('img-preview-meta-text').textContent=ni>=0?raw.substring(0,ni).trim():raw.trim();}
  else if(gi.path){
    el('img-preview-meta-text').textContent='⏳ 读取中...';
    api('/api/bind/meta',{method:'POST',body:{path:gi.path}}).then(function(d){
      if(d&&d.ok){var txt=d.positive||'';gi.prompt=txt.trim();_galleryImages[idx]=gi;localStorage.setItem('grimoire2_gallery',JSON.stringify(_galleryImages));el('img-preview-meta-text').textContent=txt.trim()||'（无）';}
      else el('img-preview-meta-text').textContent='（无）';
    }).catch(function(){el('img-preview-meta-text').textContent='（无）';});
  }
  else el('img-preview-meta-text').textContent='（无）';
  el('img-preview-prompt-popup').style.display='none';
}
function _loadPreviewImage(url){
  var img=el('img-preview-img');img.src=url;img.style.transform='scale(1)';img.style.cursor='grab';
  img.onload=function(){_previewState.natW=img.naturalWidth;_previewState.natH=img.naturalHeight;el('img-preview-res').textContent=_previewState.natW+'×'+_previewState.natH;el('img-preview-zoom').textContent='100%';_fitToWindow();};
}
function _previewNext(){
  if(_previewAlbum){
    if(_previewAlbum.images.length<2)return;
    _previewState.index=(_previewState.index+1)%_previewAlbum.images.length;
    _previewImageData=_previewAlbum.images[_previewState.index];
    _resetAndLoad(_previewImageData.url);
    var raw=_previewImageData.prompt||'';var ni=raw.indexOf('\n--neg ');if(ni<0)ni=raw.indexOf('--neg ');
    if(raw){el('img-preview-meta-text').textContent=ni>=0?raw.substring(0,ni).trim():raw.trim();}
    else if(_previewImageData.path){el('img-preview-meta-text').textContent='⏳ 读取中...';var _gi=_previewImageData;var _aidx=_previewState.index;api('/api/bind/meta',{method:'POST',body:{path:_gi.path}}).then(function(d){if(d&&d.ok){var txt=d.positive||'';if(_previewAlbum&&_previewAlbum.images[_aidx]){_previewAlbum.images[_aidx].prompt=txt.trim();_saveAlbums();}el('img-preview-meta-text').textContent=txt.trim()||'（无）';}else el('img-preview-meta-text').textContent='（无）';}).catch(function(){el('img-preview-meta-text').textContent='（无）';});}
    else el('img-preview-meta-text').textContent='（无）';
    return;
  }
  if(_galleryImages.length<2)return;_previewState.index=(_previewState.index+1)%_galleryImages.length;_previewImageData=_galleryImages[_previewState.index];_resetAndLoad(_galleryImages[_previewState.index].url);
}
function _previewPrev(){
  if(_previewAlbum){
    if(_previewAlbum.images.length<2)return;
    _previewState.index=(_previewState.index-1+_previewAlbum.images.length)%_previewAlbum.images.length;
    _previewImageData=_previewAlbum.images[_previewState.index];
    _resetAndLoad(_previewImageData.url);
    var raw=_previewImageData.prompt||'';var ni=raw.indexOf('\n--neg ');if(ni<0)ni=raw.indexOf('--neg ');
    if(raw){el('img-preview-meta-text').textContent=ni>=0?raw.substring(0,ni).trim():raw.trim();}
    else if(_previewImageData.path){el('img-preview-meta-text').textContent='⏳ 读取中...';var _gi=_previewImageData;var _aidx=_previewState.index;api('/api/bind/meta',{method:'POST',body:{path:_gi.path}}).then(function(d){if(d&&d.ok){var txt=d.positive||'';if(_previewAlbum&&_previewAlbum.images[_aidx]){_previewAlbum.images[_aidx].prompt=txt.trim();_saveAlbums();}el('img-preview-meta-text').textContent=txt.trim()||'（无）';}else el('img-preview-meta-text').textContent='（无）';}).catch(function(){el('img-preview-meta-text').textContent='（无）';});}
    else el('img-preview-meta-text').textContent='（无）';
    return;
  }
  if(_galleryImages.length<2)return;_previewState.index=(_previewState.index-1+_galleryImages.length)%_galleryImages.length;_previewImageData=_galleryImages[_previewState.index];_resetAndLoad(_galleryImages[_previewState.index].url);
}
function _resetAndLoad(url){_previewState.scale=1;_previewState.panX=0;_previewState.panY=0;_loadPreviewImage(url);_updatePreviewNav();el('img-preview-prompt-popup').style.display='none';}
function _updatePreviewNav(){
  if(_previewAlbum){
    var show=_previewAlbum.images.length>1;
    el('img-preview-prev').style.display=show?'flex':'none';
    el('img-preview-next').style.display=show?'flex':'none';
  }else{
    el('img-preview-prev').style.display=_galleryImages.length>1?'flex':'none';
    el('img-preview-next').style.display=_galleryImages.length>1?'flex':'none';
  }
}
function _closeImgPreview(){_previewAlbum=null;el('img-preview-modal').classList.remove('active');el('img-preview-prompt-popup').style.display='none';}
function _updatePreviewTransform(){var img=el('img-preview-img');img.style.transform='translate('+_previewState.panX+'px,'+_previewState.panY+'px) scale('+_previewState.scale+')';el('img-preview-zoom').textContent=Math.round(_previewState.scale*100)+'%';}
function _fitToWindow(){var cw=el('img-preview-container').clientWidth-140,ch=el('img-preview-container').clientHeight;var nw=_previewState.natW||600,nh=_previewState.natH||600;var s=Math.min(cw/nw,ch/nh,1)*0.9;_previewState.scale=s;_previewState.panX=0;_previewState.panY=0;_updatePreviewTransform();}
function _zoomIn(){_previewState.scale=Math.min(10,_previewState.scale*1.3);_updatePreviewTransform();}
function _zoomOut(){_previewState.scale=Math.max(0.05,_previewState.scale/1.3);_updatePreviewTransform();}
function _zoomReset(){_previewState.scale=1;_previewState.panX=0;_previewState.panY=0;_updatePreviewTransform();}
el('btn-img-preview-close').addEventListener('click',_closeImgPreview);
el('img-preview-modal').addEventListener('click',function(e){if(e.target===this)_closeImgPreview();});
el('img-preview-prev').addEventListener('click',_previewPrev);
el('img-preview-next').addEventListener('click',_previewNext);
el('btn-zoom-in').addEventListener('click',_zoomIn);
el('btn-zoom-out').addEventListener('click',_zoomOut);
el('btn-zoom-reset').addEventListener('click',_zoomReset);
el('btn-zoom-fit').addEventListener('click',_fitToWindow);
el('btn-img-show-prompt').addEventListener('click',function(e){
  e.stopPropagation();
  var pop=el('img-preview-prompt-popup');
  pop.style.display=pop.style.display==='none'?'block':'none';
});
// 弹出气泡中的复制/发送按钮（防抖，click 移动端也生效因为 touch-action:manipulation）
var _popupCopyEl=el('btn-img-popup-copy');
var _popupSendEl=el('btn-img-popup-send');
var _popupActionLock=0;
if(_popupCopyEl){
  _popupCopyEl.addEventListener('click',function(e){
    e.stopPropagation();
    var now=Date.now();
    if(now-_popupActionLock<500)return;
    _popupActionLock=now;
    _popupCopyMeta();
  });
}
if(_popupSendEl){
  _popupSendEl.addEventListener('click',function(e){
    e.stopPropagation();
    var now=Date.now();
    if(now-_popupActionLock<500)return;
    _popupActionLock=now;
    _popupSendMeta();
  });
}
el('btn-img-download').addEventListener('click',function(){
  var url=el('img-preview-img').src;
  if(!url)return;
  var a=document.createElement('a');
  a.href=url;
  a.download=_galleryImages[_previewState.index]?(_galleryImages[_previewState.index].filename||'image.png'):'image.png';
  a.target='_blank';
  document.body.appendChild(a);a.click();document.body.removeChild(a);
});
function _popupCopyMeta(){
  var gi=_previewImageData;if(!gi)return;
  var raw=gi.prompt||'';var negIdx=raw.indexOf('\n--neg ');if(negIdx<0)negIdx=raw.indexOf('--neg ');
  var text=negIdx>=0?raw.substring(0,negIdx).trim():raw.trim();
  copyText(text);toast('已复制');
  el('img-preview-prompt-popup').style.display='none';
}
function _popupSendMeta(){
  var gi=_previewImageData;if(!gi)return;
  var wf=el('comfyui-workflow').value;if(!wf){toast('请先选择工作流');return;}
  var raw=gi.prompt||'';var negIdx=raw.indexOf('\n--neg ');if(negIdx<0)negIdx=raw.indexOf('--neg ');
  var pr=negIdx>=0?raw.substring(0,negIdx).trim():raw.trim();
  if(!pr.trim()){toast('该图片无提示词记录');return;}
  var w=parseInt(el('comfyui-width').value)||null,h=parseInt(el('comfyui-height').value)||null;
  function _popSend(finalPrompt){
    var over=getModelOverrides(),rs=el('comfyui-rand-seed').checked;
    var wfs=S.wfSettings[wf]||{},clipmap=_getClipMapping(),negTpl=S.negTemplateAuto?S.negTemplate:'';
    S.comfyuiQueue.push({idx:S.comfyuiQueue.length,body:{prompt:finalPrompt,workflow:wf,width:w,height:h,overrides:over,rand_seed:rs,wf_settings:wfs,clip_mapping:clipmap,neg_template:negTpl,load_image:S.loadImage||null},done:false});
    if(!S.comfyuiRunning)_execNextQueue();updateQueueUI();_saveGenHistory(finalPrompt);
  }
  if(el('llm-auto-refine').checked){
    var negPart=raw.indexOf('--neg ')>=0?'\n--neg '+raw.split('--neg ')[1]:'';
    toast('⏳ AI润色中...');
    api('/api/llm/translate',{method:'POST',body:{prompt:pr,sysprompt:el('llm-sysprompt').value.trim()||'',url:el('llm-url').value,model:el('llm-model').value,key:el('llm-key').value}}).then(function(r){var fp=r.ok&&r.text?r.text:pr+(negPart||'');_popSend(fp);if(r.ok&&r.text){S.llmHistory.unshift(fp);if(S.llmHistory.length>100)S.llmHistory.pop();saveLlmHistory();}el('img-preview-modal').classList.remove('active');el('img-preview-prompt-popup').style.display='none';toast(r.ok?'已发送(已润色)到队列':'润色失败，已发送原文');});
  }else{
    _popSend(raw);el('img-preview-modal').classList.remove('active');el('img-preview-prompt-popup').style.display='none';toast('已发送到队列');
  }
}
el('img-preview-img').addEventListener('wheel',function(e){e.preventDefault();if(e.deltaY<0){_previewState.scale=Math.min(10,_previewState.scale*1.1);}else{_previewState.scale=Math.max(0.05,_previewState.scale/1.1);}_updatePreviewTransform();});
// 触摸支持：单指拖动，双指缩放
var _touchState={touches:0,startDist:0,startScale:1,startPanX:0,startPanY:0,singleX:0,singleY:0};
el('img-preview-img').addEventListener('touchstart',function(e){
  if(e.touches.length===1){
    _touchState.touches=1;
    _touchState.singleX=e.touches[0].clientX;
    _touchState.singleY=e.touches[0].clientY;
    _touchState.startPanX=_previewState.panX;
    _touchState.startPanY=_previewState.panY;
  }else if(e.touches.length===2){
    _touchState.touches=2;
    var dx=e.touches[0].clientX-e.touches[1].clientX;
    var dy=e.touches[0].clientY-e.touches[1].clientY;
    _touchState.startDist=Math.sqrt(dx*dx+dy*dy);
    _touchState.startScale=_previewState.scale;
  }
  e.preventDefault();
},{passive:false});
el('img-preview-img').addEventListener('touchmove',function(e){
  if(_touchState.touches===1&&e.touches.length===1){
    _previewState.panX=_touchState.startPanX+(e.touches[0].clientX-_touchState.singleX);
    _previewState.panY=_touchState.startPanY+(e.touches[0].clientY-_touchState.singleY);
    _updatePreviewTransform();
  }else if(_touchState.touches===2&&e.touches.length===2){
    var dx=e.touches[0].clientX-e.touches[1].clientX;
    var dy=e.touches[0].clientY-e.touches[1].clientY;
    var dist=Math.sqrt(dx*dx+dy*dy);
    if(_touchState.startDist>0){
      _previewState.scale=Math.max(0.05,Math.min(10,_touchState.startScale*(dist/_touchState.startDist)));
      _updatePreviewTransform();
    }
  }
  e.preventDefault();
},{passive:false});
el('img-preview-img').addEventListener('touchend',function(){_touchState.touches=0;});
el('img-preview-img').addEventListener('mousedown',function(e){if(e.button!==0)return;_previewState.dragging=true;_previewState.startX=e.clientX;_previewState.startY=e.clientY;_previewState.startPanX=_previewState.panX;_previewState.startPanY=_previewState.panY;this.style.cursor='grabbing';e.preventDefault();});
window.addEventListener('mousemove',function(e){if(!_previewState.dragging)return;_previewState.panX=_previewState.startPanX+(e.clientX-_previewState.startX);_previewState.panY=_previewState.startPanY+(e.clientY-_previewState.startY);_updatePreviewTransform();});
window.addEventListener('mouseup',function(){if(_previewState.dragging){_previewState.dragging=false;el('img-preview-img').style.cursor='grab';}});
document.addEventListener('keydown',function(e){if(!el('img-preview-modal').classList.contains('active'))return;if(e.key==='Escape')_closeImgPreview();if(e.key==='ArrowLeft'){e.preventDefault();_previewPrev();}if(e.key==='ArrowRight'){e.preventDefault();_previewNext();}if(e.key==='+'||e.key==='='){e.preventDefault();_zoomIn();}if(e.key==='-'){e.preventDefault();_zoomOut();}if(e.key==='0'){e.preventDefault();_zoomReset();}});

/* ===== 相册功能 ===== */
var _albumData=[];var _activeAlbumId='default';
function _getActiveAlbumName(){for(var i=0;i<_albumData.length;i++)if(_albumData[i].id===_activeAlbumId)return _albumData[i].name;return'';}
function _loadAlbums(){try{_albumData=JSON.parse(localStorage.getItem('grimoire2_albums')||'[]');}catch(e){_albumData=[];}if(!_albumData.length||!_albumData.some(function(a){return a.id==='default';}))_albumData.unshift({id:'default',name:'相册',images:[]});else{for(var i=0;i<_albumData.length;i++)if(_albumData[i].id==='default'&&_albumData[i].name==='默认相册')_albumData[i].name='相册';}_activeAlbumId=localStorage.getItem('grimoire2_active_album')||'default';_renderAlbumTabs();_renderAlbumCard();}
function _saveAlbums(){localStorage.setItem('grimoire2_albums',JSON.stringify(_albumData));localStorage.setItem('grimoire2_active_album',_activeAlbumId);_syncSave({albums:1});}
function _renderAlbumTabs(){
  var list=el('album-list');if(!list)return;var html='';
  for(var i=0;i<_albumData.length;i++){var a=_albumData[i];var isActive=a.id===_activeAlbumId;
    html+='<div class="album-tab'+(isActive?' active':'')+'" data-aid="'+esc(a.id)+'">';
    html+='📁 <span class="tab-name">'+esc(a.name)+'</span><span class="tab-count">('+a.images.length+')</span>';
    html+='<span class="tab-heart" style="color:'+(isActive?'#f44':'var(--text-muted)')+';cursor:pointer">'+(isActive?'❤':'♡')+'</span>';
    if(a.id!=='default')html+='<button class="tab-del" data-aid="'+esc(a.id)+'">🗑</button>';
    html+='</div>';
  }
  list.innerHTML=html;
  // 点击标签切换活跃相册 / 打开卡片
  qsa('.album-tab',list).forEach(function(t){t.addEventListener('click',function(e){
    if(e.target.classList.contains('tab-del')||e.target.classList.contains('tab-heart'))return;
    var aid=this.dataset.aid;
    if(_activeAlbumId!==aid){_activeAlbumId=aid;_saveAlbums();_renderAlbumTabs();_refreshGalleryHearts();_renderAlbumCard();}
    else{_renderAlbumCard();} // 已活跃的点开卡片
  });});
  // ❤ 切换活跃
  qsa('.tab-heart',list).forEach(function(h){h.addEventListener('click',function(e){e.stopPropagation();var aid=this.parentElement.dataset.aid;_activeAlbumId=aid;_saveAlbums();_renderAlbumTabs();_refreshGalleryHearts();_renderAlbumCard();});});
  // 删除
  qsa('.tab-del',list).forEach(function(b){b.addEventListener('click',function(e){e.stopPropagation();var s=parseInt(this.dataset.strike||'0')+1;this.dataset.strike=s;if(s<5){this.textContent=s;this.style.color='var(--danger)';if(this._t)clearTimeout(this._t);var self=this;this._t=setTimeout(function(){self.dataset.strike='0';self.textContent='🗑';self.style.color='';},3000);}else{var aid=this.dataset.aid;_albumData=_albumData.filter(function(x){return x.id!==aid;});if(_activeAlbumId===aid)_activeAlbumId='default';_saveAlbums();_renderAlbumTabs();_renderAlbumCard();_refreshGalleryHearts();toast('相册已删除');}});});
}
// 相册卡片轮播
var _albumCardIdx=0;var _albumCardTimer=null;
function _renderAlbumCard(){
  var album=null;for(var i=0;i<_albumData.length;i++)if(_albumData[i].id===_activeAlbumId){album=_albumData[i];break;}
  var carousel=el('album-card-carousel');if(!carousel)return;
  carousel.style.display='block';
  _stopCardCarousel();
  var hasImg=album&&album.images.length>0;
  _albumCardIdx=0;
  el('album-card-img').src=hasImg?album.images[0].url:'';
  el('album-card-img').style.display=hasImg?'block':'none';
  el('album-card-name').textContent=album?album.name:'相册';
  el('album-card-count').textContent=hasImg?('1 / '+album.images.length):'空';
  el('album-card-prev').style.display=hasImg&&album.images.length>1?'flex':'none';
  el('album-card-next').style.display=hasImg&&album.images.length>1?'flex':'none';
  if(hasImg){el('album-card-img').onload=function(){_startCardCarousel(album);};}
  // 点击卡片打开相册管理弹窗
  el('album-card').onclick=function(){_openAlbumModal();};
}
function _startCardCarousel(album){_stopCardCarousel();if(!album||album.images.length<2)return;_albumCardTimer=setInterval(function(){var nxt;do{nxt=Math.floor(Math.random()*album.images.length);}while(nxt===_albumCardIdx&&album.images.length>1);_albumCardIdx=nxt;var img=album.images[_albumCardIdx];var cardImg=el('album-card-img');cardImg.style.opacity='0';var cardEl=el('album-card');cardEl.style.borderRadius='20px';setTimeout(function(){cardImg.src=img.url;cardImg.style.opacity='1';el('album-card-count').textContent=(_albumCardIdx+1)+' / '+album.images.length;setTimeout(function(){cardEl.style.borderRadius='14px';},400);},300);},4000);}
function _stopCardCarousel(){if(_albumCardTimer){clearInterval(_albumCardTimer);_albumCardTimer=null;}}
function _openCardImage(album,idx){if(!album||!album.images[idx])return;var gi=album.images[idx];_previewAlbum=album;_previewImageData=gi;_loadPreviewImage(gi.url);_previewState.index=idx;_previewState.scale=1;_previewState.panX=0;_previewState.panY=0;var raw=gi.prompt||'';if(raw){var ni=raw.indexOf('\n--neg ');if(ni<0)ni=raw.indexOf('--neg ');el('img-preview-meta-text').textContent=ni>=0?raw.substring(0,ni).trim():raw.trim();}else if(gi.path){el('img-preview-meta-text').textContent='⏳ 读取中...';api('/api/bind/meta',{method:'POST',body:{path:gi.path}}).then(function(d){if(d&&d.ok){var txt=d.positive||'';gi.prompt=txt.trim();album.images[idx]=gi;_saveAlbums();el('img-preview-meta-text').textContent=txt.trim()||'（无）';}else el('img-preview-meta-text').textContent='（无）';}).catch(function(){el('img-preview-meta-text').textContent='（无）';});}else el('img-preview-meta-text').textContent='（无）';el('img-preview-prompt-popup').style.display='none';el('img-preview-modal').classList.add('active');_updatePreviewNav();}
el('album-card-prev').addEventListener('click',function(e){e.stopPropagation();_stopCardCarousel();_albumCardIdx=Math.max(0,_albumCardIdx-1);var a=null;for(var i=0;i<_albumData.length;i++)if(_albumData[i].id===_activeAlbumId){a=_albumData[i];break;}if(a&&a.images[_albumCardIdx]){var gi=a.images[_albumCardIdx];el('album-card-img').src=gi.url;el('album-card-count').textContent=(_albumCardIdx+1)+' / '+a.images.length;}_startCardCarousel(a);});
el('album-card-next').addEventListener('click',function(e){e.stopPropagation();_stopCardCarousel();var a=null;for(var i=0;i<_albumData.length;i++)if(_albumData[i].id===_activeAlbumId){a=_albumData[i];break;}if(a){_albumCardIdx=(_albumCardIdx+1)%a.images.length;var gi=a.images[_albumCardIdx];el('album-card-img').src=gi.url;el('album-card-count').textContent=(_albumCardIdx+1)+' / '+a.images.length;}_startCardCarousel(a);});
// 画廊爱心按钮 - 保存/取消 切换
function _saveToAlbum(gi){if(!gi||!gi.url)return false;var album=null;for(var i=0;i<_albumData.length;i++)if(_albumData[i].id===_activeAlbumId){album=_albumData[i];break;}if(!album)return false;for(var i=0;i<album.images.length;i++)if(album.images[i].url===gi.url)return false;album.images.push({url:gi.url,filename:gi.filename||'',prompt:gi.prompt||'',path:gi.path||''});_saveAlbums();_renderAlbumTabs();_renderAlbumCard();return true;}
function _isImageInAnyAlbum(url){for(var j=0;j<_albumData.length;j++){for(var k=0;k<_albumData[j].images.length;k++){if(_albumData[j].images[k].url===url)return true;}}return false;}
function _removeFromAlbum(url){var album=null;for(var i=0;i<_albumData.length;i++)if(_albumData[i].id===_activeAlbumId){album=_albumData[i];break;}if(!album)return false;var rm=null;for(var i=0;i<album.images.length;i++)if(album.images[i].url===url){rm=album.images[i];break;}var before=album.images.length;album.images=album.images.filter(function(x){return x.url!==url;});if(album.images.length<before){_saveAlbums();_renderAlbumTabs();_renderAlbumCard();if(rm&&!_galleryImages.some(function(x){return x.url===url;})&&!_isImageInAnyAlbum(url)){_galleryImages.push(rm);_saveGallery();}_galleryReRender();return true;}return false;}
function _galleryReRender(){
  if(!_galleryImages.length)return;
  var ia=el('comfyui-gallery-imgs');ia.innerHTML='';
  for(var i=0;i<_galleryImages.length;i++){
    var gi=_galleryImages[i];
    var w=document.createElement('div');w.className='gallery-img-wrap';
    var im=document.createElement('img');im.dataset.src=gi.url;im.style.background='var(--bg-tertiary)';
    im.onerror=function(){this.parentElement.style.display='none';};_observeGalImg(im);
    (function(g){im.addEventListener('click',function(){_openImgPreview(g.url,g.filename||'');});})(gi);
    var inf=document.createElement('div');inf.className='gallery-img-info';
    var lb=document.createElement('span');lb.className='gallery-img-label';lb.textContent=gi.filename||'';
    inf.appendChild(lb);w.appendChild(im);w.appendChild(inf);
    _addGalleryHeart(w,gi);_addDelBtn(w,gi);
    if(_isImageInActiveAlbum(gi.url,gi.filename))w.style.display='none';
    ia.appendChild(w);
  }
  _updateGalleryCount();
}
function _isImageInActiveAlbum(url,fn){var album=null;for(var i=0;i<_albumData.length;i++)if(_albumData[i].id===_activeAlbumId){album=_albumData[i];break;}if(!album)return false;for(var i=0;i<album.images.length;i++)if(album.images[i].url===url)return true;return false;}
function _addDelBtn(wrap,gi){var b=document.createElement('div');b.className='gallery-del-btn';b.innerHTML=icon('trash');b.title='删除(2次)';b.addEventListener('click',function(e){e.stopPropagation();var s=parseInt(this.dataset.n||'0')+1;this.dataset.n=s;if(s<2){this.style.color='var(--danger)';var sl=this;if(sl._t)clearTimeout(sl._t);sl._t=setTimeout(function(){sl.dataset.n='0';sl.style.color='';},2000);}else{// 先保存标签关联的图片到独立存储
_saveTagImageForTagIndex(gi.url);if(gi.path){api('/api/bind/delete',{method:'POST',body:{path:gi.path}});}else if(gi.filename){var bp=[];try{bp=JSON.parse(localStorage.getItem('grimoire2_bp')||'[]');}catch(e){}if(bp.length)api('/api/bind/delete-by-filename',{method:'POST',body:{filename:gi.filename,paths:bp}});}wrap.style.display='none';_galleryImages=_galleryImages.filter(function(x){return x.url!==gi.url;});_saveGallery();for(var j=0;j<_albumData.length;j++){_albumData[j].images=_albumData[j].images.filter(function(x){return x.url!==gi.url;});}_saveAlbums();_updateGalleryCount();_renderAlbumTabs();toast('已移入回收站');}});wrap.appendChild(b);}
function _updateGalleryCount(){var vis=0,albumCnt=0;for(var i=0;i<_galleryImages.length;i++){if(_isImageInActiveAlbum(_galleryImages[i].url,_galleryImages[i].filename))albumCnt++;else vis++;}el('gallery-count').textContent=vis+' 张';var ac=el('gallery-album-count');if(albumCnt>0){ac.textContent='| 相册 '+albumCnt+' 张';ac.style.display='inline';}else{ac.style.display='none';}}
function _addGalleryHeart(wrap,gi){var heart=document.createElement('div');heart.className='gallery-heart';if(_isImageInActiveAlbum(gi.url,gi.filename))heart.classList.add('liked');var an=_getActiveAlbumName();heart.innerHTML='♥<span class=heart-label>'+(an?esc(an):'')+'</span>';heart.addEventListener('click',function(e){e.stopPropagation();if(!_albumData.length||!_albumData.some(function(a){return a.id===_activeAlbumId;})){toast('请先创建或选择一个相册','');return;}if(_isImageInActiveAlbum(gi.url,gi.filename)){if(!_removeFromAlbum(gi.url)){toast('操作失败，请刷新重试','');return;}this.classList.remove('liked');wrap.style.display='block';toast('已取消收藏');}else{if(!_saveToAlbum(gi)){toast('操作失败，请刷新重试','');return;}this.classList.add('liked');wrap.style.display='none';toast('已收藏到 '+an);}_updateGalleryCount();});wrap.appendChild(heart);}
function _refreshGalleryHearts(){var wraps=document.querySelectorAll('#comfyui-gallery-imgs .gallery-img-wrap');for(var i=0;i<wraps.length;i++){var h=wraps[i].querySelector('.gallery-heart');if(h){var an=_getActiveAlbumName();h.innerHTML='♥<span class=heart-label>'+(an?esc(an):'')+'</span>';var gi=_galleryImages[i];if(gi&&_isImageInActiveAlbum(gi.url,gi.filename))h.classList.add('liked');else h.classList.remove('liked');}}}
// 相册管理弹窗
function _openAlbumModal(){_renderModalAlbumList();el('modal-album').style.display='';var mc=el('modal-album').querySelector('.modal-content');if(mc){mc.style.width='860px';mc.style.maxWidth='860px';mc.style.minWidth='860px';}el('album-new-name').focus();}
var _modalCoverTimers=[];
function _stopModalCoverTimers(){for(var i=0;i<_modalCoverTimers.length;i++)clearInterval(_modalCoverTimers[i]);_modalCoverTimers=[];}
function _renderModalAlbumList(){
  var div=el('album-modal-list');var html='';
  div.style.display='grid';div.style.gridTemplateColumns='repeat(auto-fill,180px)';div.style.gap='10px';
  for(var i=0;i<_albumData.length;i++){var a=_albumData[i];var isActive=a.id===_activeAlbumId;
    var coverImg=a.images.length?('background-image:url('+esc(a.images[Math.floor(Math.random()*a.images.length)].url)+');'):'';
    html+='<div style="display:flex;flex-direction:column;gap:4px;width:180px">';
    // 头部信息栏
    html+='<div style="display:flex;align-items:center;gap:6px">';
    html+='<span style="flex:1;font-size:12px;font-weight:600;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">📁 '+esc(a.name)+'</span>';
    html+='<span style="font-size:12px;color:var(--text-muted);white-space:nowrap">'+a.images.length+'张</span>';
    html+='<button class="album-modal-act" data-aid="'+esc(a.id)+'" style="font-size:10px;padding:2px 8px;border:1px solid '+(isActive?'var(--accent)':'var(--border)')+';border-radius:8px;background:'+(isActive?'rgba(139,124,247,0.2)':'transparent')+';color:'+(isActive?'var(--accent)':'var(--text-muted)')+';cursor:pointer;white-space:nowrap">'+(isActive?'❤活跃':'♡活跃')+'</button>';
    if(a.id!=='default')html+='<button class="album-modal-del" data-aid="'+esc(a.id)+'" style="border:none;background:none;color:var(--text-muted);cursor:pointer;font-size:15px;padding:0 3px">🗑</button>';
    html+='</div>';
    // 卡片（点击打开）
    html+='<div class="album-modal-card-click" data-aid="'+esc(a.id)+'" style="border:1px solid '+(isActive?'var(--accent)':'var(--border)')+';border-radius:8px;overflow:hidden;cursor:pointer;transition:box-shadow .2s">';
    html+='<div class="album-cover-rot" data-aid="'+esc(a.id)+'" style="aspect-ratio:9/16;'+coverImg+'background-size:cover;background-position:center;background-color:var(--bg-tertiary);position:relative;transition:background-image .6s">';
    if(!a.images.length)html+='<span style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--text-muted);font-size:12px">空</span>';
    html+='</div></div></div>';
  }
  div.innerHTML=html;
  // 封面轮播定时器
  _stopModalCoverTimers();
  qsa('.album-cover-rot',div).forEach(function(cover){var aid=cover.dataset.aid;var album=null;for(var j=0;j<_albumData.length;j++)if(_albumData[j].id===aid){album=_albumData[j];break;}if(album&&album.images.length>1){var t=setInterval(function(){var nxt;do{nxt=Math.floor(Math.random()*album.images.length);}while(cover.style.backgroundImage.indexOf(album.images[nxt].url)>=0);cover.style.backgroundImage='url('+album.images[nxt].url+')';},4000);_modalCoverTimers.push(t);}});
  // 点击卡片打开相册浏览
  qsa('.album-modal-card-click',div).forEach(function(card){card.addEventListener('click',function(e){e.stopPropagation();_stopModalCoverTimers();el('modal-album').style.display='none';_openAlbumBrowse(this.dataset.aid);});});
  // 活跃按钮
  qsa('.album-modal-act',div).forEach(function(b){b.addEventListener('click',function(e){e.stopPropagation();e.stopImmediatePropagation();_activeAlbumId=this.dataset.aid;_saveAlbums();_stopModalCoverTimers();_renderModalAlbumList();_renderAlbumTabs();_renderAlbumCard();_refreshGalleryHearts();});});
  // 删除按钮
  qsa('.album-modal-del',div).forEach(function(b){b.addEventListener('click',function(e){e.stopPropagation();e.stopImmediatePropagation();var s=parseInt(this.dataset.strike||'0')+1;this.dataset.strike=s;if(s<5){this.textContent=s;this.style.color='var(--danger)';var self=this;if(this._t)clearTimeout(this._t);this._t=setTimeout(function(){self.dataset.strike='0';self.textContent='🗑';self.style.color='';},3000);}else{var aid=this.dataset.aid;_albumData=_albumData.filter(function(x){return x.id!==aid;});if(_activeAlbumId===aid)_activeAlbumId='default';_saveAlbums();_stopModalCoverTimers();_renderModalAlbumList();_renderAlbumTabs();_renderAlbumCard();_refreshGalleryHearts();toast('相册已删除');}});});
  // 双击重命名
  qsa('span[style*="font-weight:600"]',div).forEach(function(sp){sp.title='双击重命名';sp.style.cursor='text';sp.addEventListener('dblclick',function(e){e.stopPropagation();var parent=this.parentElement;var actBtn=parent.querySelector('.album-modal-act');var aid=actBtn?actBtn.dataset.aid:'';var old=this.textContent.replace(/^📁\s*/,'');var inp=document.createElement('input');inp.type='text';inp.value=old;inp.style.cssText='width:100%;padding:2px 4px;border:1px solid var(--accent);border-radius:3px;background:var(--bg-primary);color:var(--text-primary);font-size:12px;font-weight:600;outline:none';this.textContent='';this.appendChild(inp);inp.focus();inp.select();function _renameSave(){var nm=inp.value.trim();if(nm&&nm!==old){for(var j=0;j<_albumData.length;j++){if(_albumData[j].name===nm&&_albumData[j].id!==aid){toast('名称已存在');_renderModalAlbumList();return;}}for(var j=0;j<_albumData.length;j++){if(_albumData[j].id===aid){_albumData[j].name=nm;break;}}_saveAlbums();}_renderModalAlbumList();_renderAlbumTabs();_renderAlbumCard();}inp.addEventListener('blur',_renameSave);inp.addEventListener('keydown',function(ev){if(ev.key==='Enter'){ev.preventDefault();_renameSave();}});});});
}
// 批量删除全局状态
var _batchMode=false,_batchStrikes=0,_batchAlbum=null;
function _toggleBatchMode(){
  _batchMode=!_batchMode;
  var btn=el('btn-batch-del-confirm');
  btn.dataset.strike='0';btn.textContent='确认删除 (5次)';
  btn.style.borderColor='var(--accent)';btn.style.color='var(--accent)';btn.style.background='transparent';
  var tgl=el('btn-batch-del-toggle');
  el('btn-batch-del-confirm').style.display=_batchMode?'inline-block':'none';
  el('btn-batch-select-all').style.display=_batchMode?'inline-block':'none';
  el('btn-batch-send').style.display=_batchMode?'inline-block':'none';
  el('btn-batch-reverse').style.display=_batchMode?'inline-block':'none';
  if(_batchMode){
    tgl.style.borderColor='var(--danger)';tgl.style.color='var(--danger)';tgl.style.background='rgba(232,93,110,0.25)';
    _renderBrowseGrid(_batchAlbum,true);
  }else{
    tgl.style.borderColor='var(--accent)';tgl.style.color='var(--accent)';tgl.style.background='transparent';
    _renderBrowseGrid(_batchAlbum,false);
  }
}
function _executeBatchDel(){
  if(!_batchMode){toast('请先点击批量删除');return;}
  var cbs=el('album-browse-grid').querySelectorAll('.batch-cb:checked');var urls=[];
  cbs.forEach(function(cb){urls.push({url:cb.dataset.url,filename:cb.dataset.filename||'',prompt:cb.dataset.prompt||''});});
  if(!urls.length){toast('请勾选要删除的图片');return;}
  _batchAlbum.images=_batchAlbum.images.filter(function(x){return !urls.some(function(u){return u.url===x.url;});});
  _saveAlbums();_batchMode=false;
  urls.forEach(function(u){if(!_galleryImages.some(function(x){return x.url===u.url;})&&!_isImageInAnyAlbum(u.url)){_galleryImages.push(u);}});
  if(urls.length)_saveGallery();_galleryReRender();
  var tgl=el('btn-batch-del-toggle');tgl.style.borderColor='var(--accent)';tgl.style.color='var(--accent)';tgl.style.background='transparent';
  el('btn-batch-del-confirm').style.display='none';el('btn-batch-select-all').style.display='none';el('btn-batch-send').style.display='none';el('btn-batch-reverse').style.display='none';
  _renderBrowseGrid(_batchAlbum,false);_renderAlbumCard();_renderAlbumTabs();toast('已删除 '+urls.length+' 张');
}
function _openAlbumBrowse(aid){
  var album=null;for(var i=0;i<_albumData.length;i++)if(_albumData[i].id===aid){album=_albumData[i];break;}
  if(!album){return;}
  _batchAlbum=album;_batchMode=false;_batchStrikes=0;
  el('album-browse-title').textContent='📂 '+album.name+' ('+album.images.length+')';
  el('album-browse-search').value='';
  el('btn-batch-del-toggle').style.display='inline-block';
  el('btn-batch-del-confirm').style.display='none';
  el('btn-batch-select-all').style.display='none';
  el('btn-batch-send').style.display='none';
  el('btn-batch-reverse').style.display='none';
  _renderBrowseGrid(album,false);
  el('modal-album-browse').style.display='';
}
var _albumBrowseAid=null;
var _albumBrowseFilter='';
function _renderBrowseGrid(album,showDel){
  var grid=el('album-browse-grid');var html='';
  var filter=_albumBrowseFilter.toLowerCase();
  var sorted=_sortAlbumImages(album.images,_albumSortMode);
  var filtered=sorted;
  if(filter)filtered=sorted.filter(function(x){return(x.filename||'').toLowerCase().indexOf(filter)>=0||(x.prompt||'').toLowerCase().indexOf(filter)>=0;});
  if(!filtered.length){html='<div style="text-align:center;padding:40px;color:var(--text-muted);font-size:13px">'+(filter?'未找到匹配图片':'相册为空')+'</div>';}
  else{
    for(var i=0;i<sorted.length;i++){var gi=sorted[i];
      if(filter&&(gi.filename||'').toLowerCase().indexOf(filter)<0&&(gi.prompt||'').toLowerCase().indexOf(filter)<0)continue;
      html+='<div class="album-grid-card" data-idx="'+i+'" data-url="'+esc(gi.url)+'" data-filename="'+esc(gi.filename||'')+'" data-prompt="'+esc(gi.prompt||'')+'" data-path="'+esc(gi.path||'')+'">';
      html+='<div style="position:relative;height:100%"><img data-src="'+esc(gi.url)+'" style="height:200px;width:auto;display:block;object-fit:contain;border-radius:6px;background:var(--bg-tertiary)">';
      if(showDel)html+='<input type="checkbox" class="batch-cb" data-url="'+esc(gi.url)+'" data-filename="'+esc(gi.filename||'')+'" data-prompt="'+esc(gi.prompt||'')+'" style="position:absolute;top:4px;right:4px;width:20px;height:20px;cursor:pointer;accent-color:var(--danger)" onclick="event.stopPropagation()">';
      else html+='<button class="grid-del-btn" data-url="'+esc(gi.url)+'" style="position:absolute;top:4px;right:4px;background:rgba(0,0,0,0.5);border:none;color:#fff;font-size:11px;cursor:pointer;padding:2px 6px;border-radius:4px" title="删除(需2次)">🗑</button>';
      html+='</div>';
      html+='<div class="grid-label">'+(gi.filename||'#'+(i+1))+'</div>';
      html+='</div>';
    }
  }
  grid.innerHTML=html;
  // 相册浏览懒加载
  qsa('#album-browse-grid img[data-src]',grid).forEach(function(img){_observeGalImg(img);});
  // 单张删除按钮（2次确认）
  qsa('.grid-del-btn',grid).forEach(function(b){b.addEventListener('click',function(e){e.stopPropagation();var url=this.dataset.url;var s=parseInt(this.dataset.strike||'0')+1;this.dataset.strike=s;if(s<2){this.textContent='🔥';this.style.background='rgba(232,93,110,0.6)';var self=this;if(this._t)clearTimeout(this._t);this._t=setTimeout(function(){self.dataset.strike='0';self.textContent='🗑';self.style.background='rgba(0,0,0,0.5)';},2000);}else{var rmData={url:url,filename:this.dataset.filename||'',prompt:'',path:''};album.images=album.images.filter(function(x){return x.url!==url;});_saveAlbums();if(!_galleryImages.some(function(x){return x.url===url;})&&!_isImageInAnyAlbum(url)){_galleryImages.push(rmData);_saveGallery();}_galleryReRender();_renderBrowseGrid(album,false);_renderAlbumCard();_renderAlbumTabs();toast('已移除');}});});
  // 点击卡片打开大图（批量模式下不打开）
  qsa('.album-grid-card',grid).forEach(function(card){card.addEventListener('click',function(e){if(e.target.tagName==='INPUT'||e.target.classList.contains('grid-del-btn'))return;if(showDel)return;var gi={url:this.dataset.url,filename:this.dataset.filename,prompt:this.dataset.prompt,path:this.dataset.path||''};var giOrig=null;for(var i=0;i<album.images.length;i++)if(album.images[i].url===gi.url){giOrig=album.images[i];break;}_previewAlbum=album;_previewImageData=gi;_loadPreviewImage(gi.url);_previewState.index=parseInt(this.dataset.idx)||0;_previewState.scale=1;_previewState.panX=0;_previewState.panY=0;var raw=gi.prompt||'';if(raw){var ni=raw.indexOf('\n--neg ');if(ni<0)ni=raw.indexOf('--neg ');el('img-preview-meta-text').textContent=ni>=0?raw.substring(0,ni).trim():raw.trim();}else if(gi.path){el('img-preview-meta-text').textContent='⏳ 读取中...';api('/api/bind/meta',{method:'POST',body:{path:gi.path}}).then(function(d){if(d&&d.ok){var txt=d.positive||'';if(giOrig)giOrig.prompt=txt.trim();_saveAlbums();el('img-preview-meta-text').textContent=txt.trim()||'（无）';}else el('img-preview-meta-text').textContent='（无）';}).catch(function(){el('img-preview-meta-text').textContent='（无）';});}else el('img-preview-meta-text').textContent='（无）';el('img-preview-prompt-popup').style.display='none';el('img-preview-modal').classList.add('active');_updatePreviewNav();});});
}
var _abSearchTimer;el('album-browse-search').addEventListener('input',function(){_albumBrowseFilter=this.value;clearTimeout(_abSearchTimer);_abSearchTimer=setTimeout(function(){_renderBrowseGrid(_batchAlbum,_batchMode);},300);});
var _albumSortMode='name_asc';var _sortModes=['name_asc','name_desc','added_desc','added_asc','size_desc','size_asc','width_desc','width_asc'];var _sortLabels={'name_asc':'🔤 文件名↓','name_desc':'🔤 文件名↑','added_desc':'🕐 最新↑','added_asc':'🕐 最早↑','size_desc':'📐 大图↑','size_asc':'📐 小图↑','width_desc':'↔ 最宽↑','width_asc':'↔ 最窄↑'};var _dimCache={};
var _dimSortModes={size_desc:1,size_asc:1,width_desc:1,width_asc:1};
el('btn-album-sort').addEventListener('click',function(e){e.stopPropagation();var btn=this;var existing=document.getElementById('sort-dropdown');if(existing){existing.remove();return;}var div=document.createElement('div');div.id='sort-dropdown';div.style.cssText='position:absolute;top:100%;left:0;z-index:999;background:var(--bg-secondary);border:1px solid var(--border);border-radius:6px;padding:4px;box-shadow:var(--shadow-lg);min-width:140px';var html='';_sortModes.forEach(function(m){var act=m===_albumSortMode?' active':'';html+='<div class="sort-dropdown-item'+act+'" data-mode="'+m+'" style="padding:6px 12px;cursor:pointer;border-radius:4px;font-size:12px;transition:background .1s">'+_sortLabels[m]+'</div>';});div.innerHTML=html;btn.style.position='relative';btn.appendChild(div);qsa('.sort-dropdown-item',div).forEach(function(it){it.addEventListener('click',function(ev){ev.stopPropagation();div.remove();var mode=this.dataset.mode;_albumSortMode=mode;btn.textContent=_sortLabels[mode]||'🔤 文件名↓';if(_batchAlbum){if(_dimSortModes[mode]){_loadAllDims(_batchAlbum.images,function(){_renderBrowseGrid(_batchAlbum,_batchMode);});}else{_renderBrowseGrid(_batchAlbum,_batchMode);}}});});document.addEventListener('click',function _closeSort(){var d=document.getElementById('sort-dropdown');if(d)d.remove();document.removeEventListener('click',_closeSort);},{once:true});});
function _loadAllDims(images,cb){var pending=0;var loaded=0;images.forEach(function(gi,idx){var url=gi.url||'';if(!url)return;if(_dimCache[url]){loaded++;return;}pending++;var img=new Image();img.onload=function(){_dimCache[url]={w:img.naturalWidth,h:img.naturalHeight};loaded++;if(loaded>=pending+images.filter(function(x){return _dimCache[x.url||''];}).length)if(cb)cb();};img.onerror=function(){_dimCache[url]={w:0,h:0};loaded++;if(loaded>=pending+images.filter(function(x){return _dimCache[x.url||''];}).length)if(cb)cb();};img.src=url;});if(pending===0&&cb)cb();if(pending>0)toast('正在读取 '+pending+' 张图片尺寸...','info');}
function _sortAlbumImages(arr,mode){var copy=arr.slice();var cmp=function(a,b){var va=a.filename||'',vb=b.filename||'',da=_dimCache[a.url||'']||{w:0,h:0},db=_dimCache[b.url||'']||{w:0,h:0},pa=da.w*da.h,pb=db.w*db.h;switch(mode){case'name_asc':return va.localeCompare(vb);case'name_desc':return vb.localeCompare(va);case'added_desc':return-1;case'added_asc':return 1;case'size_desc':return pb-pa;case'size_asc':return pa-pb;case'width_desc':return db.w-da.w;case'width_asc':return da.w-db.w;default:return 0;}};return copy.sort(cmp);}
el('btn-batch-select-all').addEventListener('click',function(){var cbs=el('album-browse-grid').querySelectorAll('.batch-cb');var allChecked=true;cbs.forEach(function(cb){if(!cb.checked)allChecked=false;});cbs.forEach(function(cb){cb.checked=!allChecked;});this.textContent=allChecked?'☐ 取消全选':'☑ 全选';});
function _pushToQueue(prompt,wf,w,h){var over=getModelOverrides(),rs=el('comfyui-rand-seed').checked;var wfs=S.wfSettings[wf]||{},clipmap=_getClipMapping(),negTpl=S.negTemplateAuto?S.negTemplate:'';var _qTags=S.posTags.map(function(t){return t.en;});S.comfyuiQueue.push({idx:S.comfyuiQueue.length,body:{prompt:prompt,workflow:wf,width:w,height:h,overrides:over,rand_seed:rs,wf_settings:wfs,clip_mapping:clipmap,neg_template:negTpl,load_image:S.loadImage||null,queued_tags:_qTags},done:false});}
function _urlToBase64(url,cb){var x=new XMLHttpRequest();x.responseType='blob';x.onload=function(){var rd=new FileReader();rd.onload=function(e){cb(e.target.result.split(',')[1]);};rd.readAsDataURL(x.response);};x.open('GET',url);x.send();}
el('btn-batch-send').addEventListener('click',function(){if(!_batchMode){toast('请先点击批量删除');return;}var cbs=el('album-browse-grid').querySelectorAll('.batch-cb:checked');if(!cbs.length){toast('请勾选要发送的图片');return;}var wf=el('comfyui-workflow').value;if(!wf){toast('请先选择工作流');return;}var useRefine=el('llm-auto-refine').checked;var sys=el('llm-sysprompt').value.trim()||'你是一个AI绘画提示词转换器';var sent=0;var idx=0;function _next(){if(idx>=cbs.length){if(!S.comfyuiRunning)_execNextQueue();updateQueueUI();toast('批量发送完成，共 '+sent+' 个任务');return;}var cb=cbs[idx];var prompt=cb.dataset.prompt||'';idx++;if(!prompt.trim()){setTimeout(_next,0);return;}var w=parseInt(el('comfyui-width').value)||512,h=parseInt(el('comfyui-height').value)||512;if(useRefine){toast('⏳ AI润色中...');api('/api/llm/translate',{method:'POST',body:{prompt:prompt,sysprompt:sys,url:el('llm-url').value,model:el('llm-model').value,key:el('llm-key').value}}).then(function(r){var finalPrompt=r.ok&&r.text?r.text:prompt;_pushToQueue(finalPrompt,wf,w,h);sent++;setTimeout(_next,0);});}else{_pushToQueue(prompt,wf,w,h);sent++;setTimeout(_next,0);}}_next();});
el('btn-batch-reverse').addEventListener('click',function(){if(!_batchMode){toast('请先点击批量删除');return;}var cbs=el('album-browse-grid').querySelectorAll('.batch-cb:checked');if(!cbs.length){toast('请勾选要反推的图片');return;}var wf=el('comfyui-workflow').value;if(!wf){toast('请先选择工作流');return;}var sys=el('reverse-sysprompt').value.trim()||'请描述这张图片的内容，输出英文提示词';var sent=0,fail=0;var idx=0;function _next(){if(idx>=cbs.length){if(!S.comfyuiRunning)_execNextQueue();updateQueueUI();toast('反推完成：成功 '+sent+' 个'+(fail?'，失败 '+fail+' 个':''));return;}var cb=cbs[idx];var w=parseInt(el('comfyui-width').value)||512,h=parseInt(el('comfyui-height').value)||512;idx++;toast('⏳ AI反推第 '+idx+' 张...');var url=cb.dataset.url;if(!url){fail++;setTimeout(_next,0);return;}_urlToBase64(url,function(base64){api('/api/llm/translate',{method:'POST',body:{prompt:'[图片]',sysprompt:sys,url:el('llm-url').value,model:el('llm-model').value,key:el('llm-key').value,image:base64}}).then(function(r){if(r.ok&&r.text){var rp=r.text.trim();_pushToQueue(rp,wf,w,h);S.llmHistory.unshift(rp);if(S.llmHistory.length>100)S.llmHistory.pop();saveLlmHistory();sent++;}else{fail++;}setTimeout(_next,0);});});}_next();});
el('btn-album-browse-close').addEventListener('click',function(){el('modal-album-browse').style.display='none';});
el('modal-album-browse').addEventListener('click',function(e){if(e.target===this)this.style.display='none';});
el('btn-album-create').addEventListener('click',function(){var nm=el('album-new-name').value.trim();if(!nm){toast('请输入相册名称');return;}for(var i=0;i<_albumData.length;i++){if(_albumData[i].name===nm){toast('相册名已存在');return;}}_albumData.push({id:'album_'+Date.now(),name:nm,images:[]});_saveAlbums();_renderAlbumTabs();_renderAlbumCard();_renderModalAlbumList();el('album-new-name').value='';toast('相册已创建');});
el('btn-album-close').addEventListener('click',function(){el('modal-album').style.display='none';});
el('modal-album').addEventListener('click',function(e){if(e.target===this)this.style.display='none';});
// small + button on tabs also opens modal
el('btn-album-create-small').addEventListener('click',function(){_openAlbumModal();});
// 批量导入图片到当前相册
el('btn-album-import').addEventListener('click',function(){var bp=[];try{bp=JSON.parse(localStorage.getItem('grimoire2_bp')||'[]');}catch(e){}el('bind-path-1').value=bp[0]||'';el('bind-path-2').value=bp[1]||'';el('btn-bind-scan').textContent='📥 扫描导入';_importMode=Date.now();el('modal-bind-path').style.display='';});
// 初始化
_loadAlbums();
// 底部区域初始高度
el('bottom-area').style.height=(localStorage.getItem('grimoire2_bottom_h')||220)+'px';

// 可拖动调整底部区域高度
(function(){
  var handle=el('resize-handle');if(!handle)return;
  var panel=el('bottom-area');var dragging=false,startY,startH;
  handle.addEventListener('mousedown',function(e){dragging=true;startY=e.clientY;startH=panel.offsetHeight;document.body.style.cursor='ns-resize';document.body.style.userSelect='none';e.preventDefault();});
  document.addEventListener('mousemove',function(e){if(!dragging)return;var dh=e.clientY-startY;var newH=Math.max(100,Math.min(500,startH-dh));panel.style.height=newH+'px';localStorage.setItem('grimoire2_bottom_h',newH);});
  document.addEventListener('mouseup',function(){if(!dragging)return;dragging=false;document.body.style.cursor='';document.body.style.userSelect='';});
  // 触摸支持
  handle.addEventListener('touchstart',function(e){dragging=true;startY=e.touches[0].clientY;startH=panel.offsetHeight;e.preventDefault();});
  document.addEventListener('touchmove',function(e){if(!dragging)return;var dh=e.touches[0].clientY-startY;var newH=Math.max(100,Math.min(500,startH-dh));panel.style.height=newH+'px';localStorage.setItem('grimoire2_bottom_h',newH);});
  document.addEventListener('touchend',function(){dragging=false;});
})();
/* ===== 手机端适配 ===== */
var _isMobile=window.innerWidth<=768;
function _initMobile(){
  if(!_isMobile){console.log('Not mobile');return;}
  try{
  // 显示移动端元素
  var mb=el('m-tabbar');if(mb)mb.style.display='flex';else console.error('m-tabbar missing');
  var sm=el('search-input-m');if(sm&&sm.parentElement)sm.parentElement.style.display='flex';
  // 底部Tab切换
  qsa('#m-tabbar .m-tab').forEach(function(t){
    t.addEventListener('click',function(){try{
      qsa('#m-tabbar .m-tab').forEach(function(x){x.classList.remove('active');});
      this.classList.add('active');
      var v=this.dataset.view;
      el('tag-browser').classList.toggle('m-show',v==='browser');
      el('prompt-panel').classList.toggle('m-show',v==='prompt'||v==='comfy');
      // 恢复tag-browser
      var tb=el('tag-browser');
      var elm;elm=tb.querySelector('#browser-header');if(elm)elm.style.display='';
      elm=tb.querySelector('#browser-actions');if(elm)elm.style.display='';
      elm=tb.querySelector('#tag-grid');if(elm)elm.style.display='';
      var sr=tb.querySelector('.search-on-mobile');if(sr)sr.style.display='flex';
      var sri=tb.querySelector('#search-results-info');if(sri)sri.style.display='';
      elm=tb.querySelector('#m-selected-bar');if(elm)elm.style.display='';
      // 画廊移回原位
      var gal=document.getElementById('comfyui-gallery');
      if(gal&&gal.parentElement!==tb){tb.appendChild(gal);}
      if(v==='comfy'){
        var pp=el('prompt-panel');
        var elm;elm=pp.querySelector('.panel-tabs');if(elm)elm.style.display='none';
        elm=pp.querySelector('#panel-positive');if(elm)elm.style.display='none';
        elm=pp.querySelector('#panel-negative');if(elm)elm.style.display='none';
        elm=pp.querySelector('.preview-section');if(elm)elm.style.display='none';
        elm=pp.querySelector('.llm-section');if(elm)elm.style.display='none';
        elm=pp.querySelector('.comfyui-panel');if(elm)elm.style.display='block';
        // 画廊移到prompt-panel底部
        if(gal){gal.style.display='block';pp.appendChild(gal);}
      }else if(v==='prompt'){
        var pp=el('prompt-panel');
        var tabs=pp.querySelector('.panel-tabs');if(tabs)tabs.style.display='';
        var pc=pp.querySelector('#panel-positive');if(pc)pc.style.display='';
        var ps=pp.querySelector('.preview-section');if(ps)ps.style.display='';
        var ls=pp.querySelector('.llm-section');if(ls)ls.style.display='';
        var cp=pp.querySelector('.comfyui-panel');if(cp)cp.style.display='none';
      }
      _updateMobileSelected();
    }catch(e){toast('错误:'+e.message);}});
  });
  // 抽屉
  el('m-overlay').addEventListener('click',function(){_closeDrawer();});
  el('m-drawer-close').addEventListener('click',_closeDrawer);
  // 手机搜索
  var _mSearchTimer;el('search-input-m').addEventListener('input',function(){
    var q=this.value.trim();
    el('search-input').value=q;
    var b=el('btn-search-clear-m');
    if(q){b.style.display='inline-block';clearTimeout(_mSearchTimer);_mSearchTimer=setTimeout(function(){doSearch(q);},300);}
    else{b.style.display='none';clearTimeout(_mSearchTimer);clearSearch();}
  });
  el('btn-search-clear-m').addEventListener('click',function(){
    el('search-input-m').value='';el('search-input').value='';
    this.style.display='none';clearSearch();
  });
  // 免责声明
  // UI设置
el('btn-ui-settings').addEventListener('click',function(){el('modal-ui-settings').style.display='';});
el('btn-ui-close').addEventListener('click',function(){el('modal-ui-settings').style.display='none';});
el('modal-ui-settings').addEventListener('click',function(e){if(e.target===this)this.style.display='none';});
el('ui-gradient').addEventListener('change',function(){
  document.body.classList.toggle('no-gradient',!this.checked);
  localStorage.setItem('grimoire2_ui_gradient',this.checked?'1':'0');
});
el('ui-glass').addEventListener('change',function(){
  document.body.classList.toggle('no-glass',!this.checked);
  localStorage.setItem('grimoire2_ui_glass',this.checked?'1':'0');
});
el('btn-ui-reset').addEventListener('click',function(){
  localStorage.removeItem('grimoire2_ui_gradient');localStorage.removeItem('grimoire2_ui_glass');
  document.body.classList.remove('no-gradient','no-glass');
  el('ui-gradient').checked=true;el('ui-glass').checked=true;
  el('modal-ui-settings').style.display='none';toast('已重置为默认');
});
// 加载UI设置
(function(){
  if(localStorage.getItem('grimoire2_ui_gradient')==='0'){document.body.classList.add('no-gradient');el('ui-gradient').checked=false;}
  if(localStorage.getItem('grimoire2_ui_glass')==='0'){document.body.classList.add('no-glass');el('ui-glass').checked=false;}
})();
  // 抽屉内分类点击
  el('m-action-favs').addEventListener('click',function(){
    var favs=Object.keys(S.favs);
    var html='<div style="padding:4px 12px 8px">';
      if(favs.length===0)html+='<div style="font-size:11px;color:var(--text-muted);padding:8px 0">暂无收藏</div>';
      else for(var i=0;i<favs.length;i++){var en=favs[i];var zh=findZh(en)||en;html+='<div style="display:flex;align-items:center;gap:6px;padding:8px 0;border-bottom:1px solid rgba(255,255,255,0.04);font-size:12px;cursor:pointer" class=m-fav-item data-en="'+esc(en)+'" data-zh="'+esc(zh||'')+'"><span style=flex:1>'+icon('star')+' '+esc(zh||en)+'</span><span style="font-size:10px;color:var(--text-muted)">'+esc(en)+'</span><button class=m-fav-del data-en="'+esc(en)+'" style="border:none;background:none;color:var(--text-muted);font-size:14px;cursor:pointer;padding:4px">✕</button></div>';}
    html+='</div>';
    var div=el('m-favs-content');div.innerHTML=html;
    div.style.display=div.style.display==='none'?'block':'none';
    qsa('.m-fav-item',div).forEach(function(it){it.addEventListener('click',function(e){if(e.target.classList.contains('m-fav-del'))return;var en=this.dataset.en,zh=this.dataset.zh;if(S.activeTab==='negative'){if(isSelected(en,'negative'))removeTag(en,'negative');else addTag(en,zh,'negative');}else{if(isSelected(en,'positive'))removeTag(en,'positive');else addTag(en,zh,'positive');}});});
    qsa('.m-fav-del',div).forEach(function(b){b.addEventListener('click',function(e){e.stopPropagation();toggleFav(this.dataset.en);setTimeout(function(){el('m-action-favs').click();el('m-action-favs').click();},50);});});
  });
  el('m-action-presets').addEventListener('click',function(){
    var div=el('m-presets-content');
    var html='<div style="padding:4px 12px 8px;font-size:11px;color:var(--text-muted)">加载中...</div>';
    div.innerHTML=html;div.style.display=div.style.display==='none'?'block':'none';
    if(div.style.display==='none')return;
    api('/api/presets').then(function(d){
      var list=(d.builtin||[]).concat(d.user||[]);
      var html='<div style="padding:4px 12px 8px">';
      if(list.length===0)html+='<div style="font-size:11px;color:var(--text-muted);padding:8px 0">暂无预设</div>';
      else for(var i=0;i<list.length;i++){var p=list[i];html+='<div style="display:flex;align-items:center;gap:4px;padding:8px 0;border-bottom:1px solid rgba(255,255,255,0.04);font-size:12px;cursor:pointer" class=m-preset-item data-name="'+esc(p.name)+'" data-type="'+(p._filename?'user':'builtin')+'"><span style=flex:1>'+esc(p.name)+' <span style="font-size:10px;color:var(--text-muted)">('+p.tags.length+'个)</span></span></div>';}
      html+='</div>';div.innerHTML=html;
      qsa('.m-preset-item',div).forEach(function(it){it.addEventListener('click',function(){
        var name=this.dataset.name;var tp=this.dataset.type;
        if(tp==='builtin'){for(var i=0;i<d.builtin.length;i++)if(d.builtin[i].name===name){applyPreset(d.builtin[i]);break;}}
        else{for(var i=0;i<d.user.length;i++)if(d.user[i]._filename===name||d.user[i].name===name){applyPreset(d.user[i]);break;}}
        _closeDrawer();toast('已加载预设: '+name);
      });});
    });
  });
  el('m-action-history').addEventListener('click',function(){
    var m=el('m-history-content');
    m.style.display=m.style.display==='none'?'block':'none';
  });
  el('m-action-randprof').addEventListener('click',function(){_closeDrawer();setTimeout(function(){el('btn-rand-profile').click();},200);});
  el('m-drawer-randprof').addEventListener('click',function(){_closeDrawer();setTimeout(function(){el('btn-rand-profile').click();},200);});
  // 标签模式切换放搜索栏旁
  var tagModeBtn=el('btn-tag-mode');tagModeBtn.style.display='none';
  el('search-input-m').parentElement.appendChild(tagModeBtn);
  tagModeBtn.style.display='';
  tagModeBtn.style.cssText='font-size:10px;padding:4px 8px;border:1px solid var(--border);border-radius:4px;background:var(--bg-primary);color:var(--text-muted);cursor:pointer;white-space:nowrap';
  // 分类按钮放到搜索栏旁
  var menuBtn=document.createElement('button');
  menuBtn.id='m-menu-btn';
  menuBtn.style.cssText='flex-shrink:0;font-size:12px;padding:8px 14px;border:1px solid var(--border);border-radius:6px;background:var(--bg-primary);color:var(--text-primary);cursor:pointer;white-space:nowrap';
  menuBtn.innerHTML=icon('folder')+'选择分类';
  menuBtn.addEventListener('click',function(){el('m-overlay').classList.add('show');el('m-drawer').classList.add('show');_buildMobileDrawer();});
  el('search-input-m').parentElement.insertBefore(menuBtn,el('search-input-m'));
  // 初始更新
  _buildMobileDrawer();
  _updateMobileSelected();
  // 恢复保存的Tab状态
  if(S._restoreTab){var tb=document.querySelector('#m-tabbar .m-tab[data-view="'+S._restoreTab+'"]');if(tb)tb.click();}
  }catch(e){console.error('InitMobile:',e);}
}
// 手机端独立初始化（避免被 _initMobile 的 try/catch 打断）
function _initMobileUI(){
  if(!_isMobile)return;
  try{
    // 全屏按钮
    el('btn-fullscreen').addEventListener('click',function(){
      try{
        if(document.fullscreenElement||document.webkitFullscreenElement){
          if(document.exitFullscreen)document.exitFullscreen();
          else if(document.webkitExitFullscreen)document.webkitExitFullscreen();
        }else{
          var de=document.documentElement;
          if(de.requestFullscreen){de.requestFullscreen().catch(function(e){toast('全屏失败:'+e.message);});}
          else if(de.webkitRequestFullscreen){de.webkitRequestFullscreen();}
          else{toast('当前浏览器不支持全屏');}
        }
      }catch(e){toast('全屏出错:'+e.message);}
    });
    // 免责声明
    el('btn-disclaimer-m').addEventListener('click',function(){el('disclaimer-modal').classList.add('show');});
    el('btn-disclaimer-close').addEventListener('click',function(){el('disclaimer-modal').classList.remove('show');});
    el('disclaimer-modal').addEventListener('click',function(e){if(e.target===this)this.classList.remove('show');});
    // 标签分类按钮
    var oldMenu=document.getElementById('m-menu-btn');
    if(!oldMenu){
      var menuBtn=document.createElement('button');
      menuBtn.id='m-menu-btn';
      menuBtn.style.cssText='flex-shrink:0;font-size:12px;padding:8px 14px;border:1px solid var(--border);border-radius:6px;background:var(--bg-primary);color:var(--text-primary);cursor:pointer;white-space:nowrap';
      menuBtn.innerHTML=icon('folder')+'选择分类';
      menuBtn.addEventListener('click',function(){el('m-overlay').classList.add('show');el('m-drawer').classList.add('show');_buildMobileDrawer();});
      el('search-input-m').parentElement.insertBefore(menuBtn,el('search-input-m'));
    }
  }catch(e){console.error('MobileUI:',e);}
}
_initMobileUI();

function _closeDrawer(){
  el('m-overlay').classList.remove('show');
  el('m-drawer').classList.remove('show');
}

function _buildMobileDrawer(){
  var list=el('m-cat-list');
  if(!S.allData){list.innerHTML='';return;}
  var html='';
  for(var i=0;i<S.allData.categories.length;i++){
    var c=S.allData.categories[i];
    var cl=(S.catLimits[c.name]!==undefined&&S.catLimits[c.name]!==null)?S.catLimits[c.name]:3;
    html+='<div class=m-cat-header data-cat="'+esc(c.name)+'" style="display:flex;align-items:center;gap:6px;padding:10px 0;border-bottom:1px solid rgba(255,255,255,0.04);font-size:13px;color:var(--text-primary);cursor:pointer">';
    var cm=S.catModes[c.name]==='cat'?'cat':'sc';
    html+='<span class=m-arrow>▶</span><span style=flex:1>'+esc(c.name)+' ('+c.subcategories.length+')</span>';
    html+='<button class=m-cat-mode-btn data-cat="'+esc(c.name)+'" style="padding:2px 6px;border:1px solid var(--border);border-radius:4px;background:var(--bg-primary);color:var(--text-muted);font-size:13px;cursor:pointer;margin-right:4px" title='+(cm==='cat'?'按分类随机':'按子类随机')+'>'+(cm==='cat'?'<span class="svg-icon"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg></span> 分类':'<span class="svg-icon"><svg viewBox="0 0 24 24"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg></span> 子类')+'</button>';
    html+='<div class=m-stepper><button class=ms-btn data-cat="'+esc(c.name)+'" data-dir=-1>-</button><span class=ms-val>'+cl+'</span><button class=ms-btn data-cat="'+esc(c.name)+'" data-dir=1>+</button></div>';
    html+='</div>';
    html+='<div class=m-sub-list>';
    for(var j=0;j<c.subcategories.length;j++){
      var sc=c.subcategories[j];
      var sk=c.name+'|'+sc.name;
      var sl=(S.scLimits[sk]!==undefined&&S.scLimits[sk]!==null)?S.scLimits[sk]:1;
      var ac=S.activeSc===sc.name&&S.activeCat===c.name?' active':'';
      html+='<div class="m-sub-item'+ac+'" data-cat="'+esc(c.name)+'" data-sc="'+esc(sc.name)+'">';
      html+='<span class=sub-label>'+esc(sc.name)+' ('+sc.tags.length+')</span>';
      html+='<div class=m-stepper><button class=ms-btn data-sckey="'+esc(sk)+'" data-dir=-1>-</button><span class=ms-val>'+sl+'</span><button class=ms-btn data-sckey="'+esc(sk)+'" data-dir=1>+</button></div>';
      html+='</div>';
    }
    html+='</div>';
  }
  list.innerHTML=html;
  // 折叠
  qsa('.m-cat-header',list).forEach(function(h){
    h.addEventListener('click',function(e){
      if(e.target.classList.contains('ms-btn')||e.target.classList.contains('m-cat-mode-btn'))return;
      var sub=this.nextElementSibling;
      var arrow=this.querySelector('.m-arrow');
      sub.classList.toggle('open');arrow.classList.toggle('open');
    });
  });
  // 步进器
  qsa('.ms-btn',list).forEach(function(b){
    b.addEventListener('click',function(e){
      e.stopPropagation();
      var d=parseInt(this.dataset.dir);
      var valEl=this.parentElement.querySelector('.ms-val');
      var v=parseInt(valEl.textContent)||0;
      v=Math.max(0,Math.min(99,v+d));
      valEl.textContent=v;
      if(this.dataset.cat){S.catLimits[this.dataset.cat]=v;saveCatLimits();}
      if(this.dataset.sckey){S.scLimits[this.dataset.sckey]=v;saveScLimits();}
    });
  });
  // 随机模式切换
  qsa('.m-cat-mode-btn',list).forEach(function(b){
    b.addEventListener('click',function(e){
      e.stopPropagation();
      var cat=this.dataset.cat;
      S.catModes[cat]=S.catModes[cat]==='cat'?'sc':'cat';
      saveCatModes();
      this.innerHTML=S.catModes[cat]==='cat'?'<span class="svg-icon"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg></span> 分类':'<span class="svg-icon"><svg viewBox="0 0 24 24"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg></span> 子类';
      this.title=S.catModes[cat]==='cat'?'按分类随机':'按子类随机';
    });
  });
  // 子类点击
  qsa('.m-sub-item',list).forEach(function(it){
    it.addEventListener('click',function(e){
      if(e.target.classList.contains('ms-btn'))return;
      S.isSearching=false;S.activeCat=this.dataset.cat;S.activeSc=this.dataset.sc;
      el('search-input').value='';el('search-input-m').value='';
      el('btn-search-clear').style.display='none';el('btn-search-clear-m').style.display='none';
      el('search-results-info').style.display='none';
      qsa('.m-sub-item',list).forEach(function(s){s.classList.remove('active');});
      this.classList.add('active');
      _closeDrawer();
      renderGrid();
      _updateMobileSelected();
    });
  });
}

function _updateMobileSelected(){
  if(!_isMobile)return;
  var pos=S.posTags.length,neg=S.negTags.length;
  el('m-sel-pos-count').textContent='('+pos+')';
  el('m-sel-neg-count').textContent='('+neg+')';
  var bar=el('m-selected-bar');
  var tagsEl=el('m-sel-tags');
  if(pos===0&&neg===0){bar.classList.remove('show');return;}
  bar.classList.add('show');
  var all=S.posTags.slice();
  var html='';
  for(var i=0;i<all.length;i++){
    var t=all[i];
    var locked=t.locked;
    html+='<div class=selected-chip style="display:flex;align-items:center;gap:4px;padding:6px 10px;border-radius:12px;background:var(--tag-selected-bg);border:1px solid '+(locked?'#e6a848':'var(--accent)')+';font-size:11px" data-en="'+esc(t.en)+'" data-panel=positive>';
    html+='<span class=chip-lock data-en="'+esc(t.en)+'" data-panel=positive style="font-size:14px;cursor:pointer;display:flex;'+(locked?'color:#e6a848;':'color:#5e6078;')+'" title="'+(locked?'已锁定-点击解锁':'点击锁定')+'">'+(locked?icon('lock'):icon('unlock'))+'</span>';
    html+='<span style=flex:1>'+esc(t.zh||t.en)+'</span>';
    html+='<span class=chip-remove data-en="'+esc(t.en)+'" data-panel=positive style=color:var(--danger);font-weight:bold;cursor:pointer;font-size:14px title=移除>✕</span>';
    html+='</div>';
  }
  for(var i=0;i<S.negTags.length;i++){
    var t=S.negTags[i];
    var locked=t.locked;
    html+='<div class=selected-chip style="display:flex;align-items:center;gap:4px;padding:6px 10px;border-radius:12px;background:#3d2020;border:1px solid '+(locked?'#e6a848':'var(--danger)')+';font-size:11px" data-en="'+esc(t.en)+'" data-panel=negative>';
    html+='<span class=chip-lock data-en="'+esc(t.en)+'" data-panel=negative style="font-size:14px;cursor:pointer;'+(locked?'color:#e6a848;':'color:#5e6078;')+'" title="'+(locked?'已锁定-点击解锁':'点击锁定')+'">'+(locked?'🔒':'🔓')+'</span>';
    html+='<span style=flex:1>'+esc(t.zh||t.en)+'</span>';
    html+='<span class=chip-remove data-en="'+esc(t.en)+'" data-panel=negative style=color:var(--danger);font-weight:bold;cursor:pointer;font-size:14px title=移除>✕</span>';
    html+='</div>';
  }
  tagsEl.innerHTML=html;
  // 点击标签文字=移除
  qsa('.selected-chip',tagsEl).forEach(function(ch){
    ch.addEventListener('click',function(e){
      if(e.target.classList.contains('chip-lock')||e.target.classList.contains('chip-remove'))return;
      removeTag(this.dataset.en,this.dataset.panel);
      _updateMobileSelected();
      if(!S.isSearching)renderGrid();
    });
  });
  // 锁定按钮
  qsa('.chip-lock',tagsEl).forEach(function(lk){
    lk.addEventListener('click',function(e){
      e.stopPropagation();
      var en=this.dataset.en;
      var p=this.dataset.panel;
      var a=p==='negative'?S.negTags:S.posTags;
      for(var i=0;i<a.length;i++)if(a[i].en===en){a[i].locked=!a[i].locked;break;}
      var panel=p==='negative'?'negative':'positive';
      refreshPanel(panel);saveLocked();
      _updateMobileSelected();
    });
  });
  // 移除按钮
  qsa('.chip-remove',tagsEl).forEach(function(rm){
    rm.addEventListener('click',function(e){
      e.stopPropagation();
      removeTag(this.dataset.en,this.dataset.panel);
      _updateMobileSelected();
      if(!S.isSearching)renderGrid();
    });
  });
}

// 监听窗口变化
window.addEventListener('resize',function(){
  var was=_isMobile;
  _isMobile=window.innerWidth<=768;
  if(_isMobile&&!was)_initMobile();
  if(!_isMobile&&was)location.reload();
});

// 初始检测
if(_isMobile)_initMobile();
// 桌面端免责声明
el('btn-disclaimer-desktop').addEventListener('click',function(){el('disclaimer-modal-desktop').style.display='';});
el('btn-disclaimer-desktop-close').addEventListener('click',function(){el('disclaimer-modal-desktop').style.display='none';});



// 标签卡片图片上限设置（默认3张）
var _tagMaxImgs=3;
try{_tagMaxImgs=parseInt(localStorage.getItem('grimoire2_tagMaxImgs'))||3;}catch(e){}
function _saveTagMaxImgs(){localStorage.setItem('grimoire2_tagMaxImgs',String(_tagMaxImgs));}

// 标签可视化索引
var _tagImgIndex={};try{_tagImgIndex=JSON.parse(localStorage.getItem('grimoire2_tagimgs')||'{}');}catch(e){}
function _updateTagImgIndex(enList,imgUrl,imgFile){
  if(!enList||!enList.length||!imgUrl)return;
  for(var ti=0;ti<enList.length;ti++){
    var en=enList[ti];if(!en)continue;
    if(!_tagImgIndex[en])_tagImgIndex[en]=[];
    var arr=_tagImgIndex[en],found=-1;
    for(var fi=0;fi<arr.length;fi++){if(arr[fi].url===imgUrl){found=fi;break;}}
    if(found>=0){var item=arr.splice(found,1)[0];arr.unshift(item);}
    else{
      arr.unshift({url:imgUrl,filename:imgFile||''});
      // 超出上限时清理最旧的图片
      if(arr.length>_tagMaxImgs){
        var dropped=arr[_tagMaxImgs];
        if(dropped.localUrl){
          var _otherRef=false;
          for(var _oe in _tagImgIndex){
            if(_oe===en)continue;
            for(var _oi=0;_oi<_tagImgIndex[_oe].length;_oi++){
              if(_tagImgIndex[_oe][_oi].url===dropped.url){_otherRef=true;break;}
            }
            if(_otherRef)break;
          }
          if(!_otherRef){
            var _inGallery=_galleryImages&&_galleryImages.some(function(x){return x.url===dropped.url;});
            var _inAlbum=false;
            for(var _ai=0;_ai<_albumData.length;_ai++){
              if(_albumData[_ai].images.some(function(x){return x.url===dropped.url;})){_inAlbum=true;break;}
            }
            if(!_inGallery&&!_inAlbum){
              var _parts=dropped.localUrl.split('/');var _fn=_parts[_parts.length-1];
              api('/api/tag-img/delete',{method:'POST',body:{filename:_fn}});
            }
          }
        }
        arr.length=_tagMaxImgs;
      }
      _saveTagImageForTagIndex(imgUrl);
    }
  }
  localStorage.setItem('grimoire2_tagimgs',JSON.stringify(_tagImgIndex));
}
// 保存标签关联图片到独立存储（添加索引时立即调用，删除返图前也会调用）
var _savingTagUrls={};
function _saveTagImageForTagIndex(imgUrl,callback){
  if(!imgUrl)return;
  // 检查是否已经被保存过了（有 localUrl 说明已持久化）
  var alreadySaved=false;
  for(var en in _tagImgIndex){
    var arr=_tagImgIndex[en];
    for(var i=0;i<arr.length;i++){
      if(arr[i].url===imgUrl&&arr[i].localUrl){alreadySaved=true;break;}
    }
    if(alreadySaved)break;
  }
  if(alreadySaved||_savingTagUrls[imgUrl]){if(callback)callback();return;}
  _savingTagUrls[imgUrl]=true;
  // 通过服务端复制图片到 tag_assets
  api('/api/tag-img/save',{method:'POST',body:{url:imgUrl}}).then(function(r){
    delete _savingTagUrls[imgUrl];
    if(r.ok&&r.localUrl){
      for(var en in _tagImgIndex){
        var arr=_tagImgIndex[en];
        for(var i=0;i<arr.length;i++){
          if(arr[i].url===imgUrl)arr[i].localUrl=r.localUrl;
        }
      }
      localStorage.setItem('grimoire2_tagimgs',JSON.stringify(_tagImgIndex));
    }
    if(callback)callback();
  }).catch(function(){delete _savingTagUrls[imgUrl];if(callback)callback();});
}
function _rebuildTagImgIndex(){_tagImgIndex={};for(var gi=0;gi<_galleryImages.length;gi++){var g=_galleryImages[gi];if(g.tags&&g.tags.length)_updateTagImgIndex(g.tags,g.url,g.filename);}localStorage.setItem('grimoire2_tagimgs',JSON.stringify(_tagImgIndex));}

function _openTagGallery(tagEn){
  var imgs=_tagImgIndex&&_tagImgIndex[tagEn]||[];
  if(!imgs.length){toast('该标签暂无关联图片');return;}
  el('gallery-all-count').textContent='('+imgs.length+' 张) "'+tagEn+'"';
  var grid=el('gallery-all-grid');grid.innerHTML='';
  for(var gi=0;gi<imgs.length;gi++){(function(img){
    var dispUrl=img.localUrl||img.url;
    var wrap=document.createElement('div');wrap.className='gallery-img-wrap';wrap.style.cssText='position:relative;display:inline-block;height:auto';
    var elm=document.createElement('img');elm.dataset.src=dispUrl;elm.style.cssText='height:240px;width:auto;border-radius:6px;cursor:pointer;object-fit:cover;background:var(--bg-tertiary)';elm.title=img.filename||'';
    elm.onerror=function(){this.parentElement.style.display='none';if(!img.localUrl&&tagEn)_tagCardImgError(this,tagEn);};_observeGalImg(elm);
    elm.addEventListener('click',function(){_openImgPreview(dispUrl,img.filename||'');});
    wrap.appendChild(elm);grid.appendChild(wrap);
  })(imgs[gi]);}
  el('modal-gallery-all').style.display='';
}

// 浏览全部标签（文字列表 + 勾选批量删除）
function _openTagBrowseModal(catName,scName){
  var tags=[];
  if(!S.allData)return;
  for(var ci=0;ci<S.allData.categories.length;ci++){
    var c=S.allData.categories[ci];
    if(c.name===catName){
      for(var si=0;si<c.subcategories.length;si++){
        var sc=c.subcategories[si];
        if(sc.name===scName){
          tags=sc.tags.slice();
          break;
        }
      }
      break;
    }
  }
  if(!tags.length){toast('该子类别暂无标签');return;}
  el('browse-tags-title').textContent=catName+' › '+scName+' ('+tags.length+'个)';
  var listEl=el('browse-tags-list');
  // 改为多列网格布局
  listEl.style.display='grid';
  listEl.style.gridTemplateColumns='repeat(auto-fill,minmax(200px,1fr))';
  listEl.style.gap='6px';
  listEl.style.alignContent='start';
  var html='';
  for(var i=0;i<tags.length;i++){
    var t=tags[i];
    html+='<label class="browse-tag-item" data-en="'+esc(t.en)+'" style="display:flex;align-items:center;gap:8px;padding:7px 10px;cursor:pointer;border-radius:6px;font-size:14px;user-select:none" onclick="return false">'+
      '<input type="checkbox" class="browse-tag-cb" data-en="'+esc(t.en)+'" data-cat="'+esc(catName)+'" data-sc="'+esc(scName)+'" style="accent-color:var(--danger);width:18px;height:18px;cursor:pointer;flex-shrink:0;pointer-events:none">'+
      '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0">'+
        '<b>'+esc(t.zh||t.en)+'</b>'+
        (t.zh?' <span style="color:var(--text-muted);font-size:12px">'+esc(t.en)+'</span>':'')+
      '</span>'+
      '</label>';
  }
  listEl.innerHTML=html;
  // 鼠标拖拽批量勾选（区分单击和拖拽）
  var _dragOn=false,_dragItemIdx=-1,_dragState=false,_dragMoved=false;
  var items=listEl.querySelectorAll('.browse-tag-item');
  listEl.addEventListener('mousedown',function(e){
    var item=e.target.closest('.browse-tag-item');
    if(!item)return;
    _dragOn=true;_dragMoved=false;
    for(var di=0;di<items.length;di++){if(items[di]===item){_dragItemIdx=di;break;}}
    var cb=item.querySelector('.browse-tag-cb');
    _dragState=!cb.checked;
    e.preventDefault();
  });
  listEl.addEventListener('mousemove',function(e){
    if(!_dragOn)return;
    var item=e.target.closest('.browse-tag-item');
    if(!item)return;
    var curIdx=-1;
    for(var di=0;di<items.length;di++){if(items[di]===item){curIdx=di;break;}}
    if(curIdx<0)return;
    if(curIdx!==_dragItemIdx)_dragMoved=true;
    var start=Math.min(_dragItemIdx,curIdx),end=Math.max(_dragItemIdx,curIdx);
    for(var di=start;di<=end;di++){
      var ci=items[di].querySelector('.browse-tag-cb');
      if(ci.checked!==_dragState){ci.checked=_dragState;items[di].style.background=_dragState?'var(--tag-selected-bg)':'transparent';}
    }
    _updateBrowseDelBtn();
  });
  if(window._bdEndDrag){document.removeEventListener('mouseup',window._bdEndDrag);}
  window._bdEndDrag=function(){
    if(!_dragOn)return;
    _dragOn=false;
    if(!_dragMoved&&_dragItemIdx>=0){
      var item=items[_dragItemIdx];
      var cb=item.querySelector('.browse-tag-cb');
      cb.checked=_dragState;
      item.style.background=_dragState?'var(--tag-selected-bg)':'transparent';
      _updateBrowseDelBtn();
    }
  };
  document.addEventListener('mouseup',window._bdEndDrag);
  document.addEventListener('mouseup',function _endDrag(){
    _dragOn=false;
    document.removeEventListener('mouseup',_endDrag);
  });
  // 绑定勾选变化事件
  el('btn-browse-tags-all').textContent='☐ 全选';
  _updateBrowseDelBtn();
  qsa('.browse-tag-cb',listEl).forEach(function(cb){
    cb.addEventListener('change',function(){
      var item=this.closest('.browse-tag-item');
      if(item)item.style.background=this.checked?'var(--tag-selected-bg)':'transparent';
      _updateBrowseDelBtn();
    });
  });
  el('modal-browse-tags').style.display='';
}

function _updateBrowseDelBtn(){
  var cbs=document.querySelectorAll('#browse-tags-list .browse-tag-cb');
  var checked=0;
  cbs.forEach(function(cb){if(cb.checked)checked++;});
  var btn=el('btn-browse-tags-del');
  btn.textContent='🗑 删除选中 ('+checked+')';
  btn.style.opacity=checked>0?'1':'0.5';
}

// 绑定浏览标签弹窗按钮
var _browseBound=false;
function _bindBrowseModal(){
  if(_browseBound)return;
  _browseBound=true;
  el('btn-browse-tags-all').addEventListener('click',function(){
    var cbs=document.querySelectorAll('#browse-tags-list .browse-tag-cb');
    var allChecked=true;
    cbs.forEach(function(cb){if(!cb.checked)allChecked=false;});
    cbs.forEach(function(cb){cb.checked=!allChecked;});
    this.textContent=allChecked?'☐ 全选':'☑ 全选';
    _updateBrowseDelBtn();
  });
  el('btn-browse-tags-del').addEventListener('click',function(){
    // 显式遍历所有 checkbox，收集选中的
    var allCheckboxes=document.querySelectorAll('#browse-tags-list .browse-tag-cb');
    var selected=[];
    allCheckboxes.forEach(function(cb){if(cb.checked)selected.push(cb);});
    if(!selected.length){toast('请先勾选要删除的标签');return;}
    // 显示已选标签和确认
    var names=selected.map(function(cb){return cb.dataset.en;}).join(', ');
    if(names.length>200)names=names.substring(0,200)+'... (+'+(selected.length-10)+'个)';
    if(!confirm('确定要删除以下 '+selected.length+' 个标签吗？此操作不可恢复。\n\n'+names))return;
    // ⚠ 串行删除：逐个发送请求，避免并发写入导致 JSON 文件损坏
    var ok=0,fail=0,idx=0;
    function deleteNext(){
      if(idx>=selected.length){
        if(fail){toast('已删除 '+ok+' 个标签，'+fail+' 个失败','error');}else{toast('已批量删除 '+ok+' 个标签','success');}
        loadAllData();refreshPanel('positive');refreshPanel('negative');updatePreview();
        el('modal-browse-tags').style.display='none';
        return;
      }
      var cb=selected[idx];idx++;
      var en=cb.dataset.en,cat=cb.dataset.cat,sc=cb.dataset.sc;
      if(!en){deleteNext();return;}
      // 从正负面已选标签中移除
      if(S.posTags.some(function(t){return t.en===en;}))S.posTags=S.posTags.filter(function(t){return t.en!==en;});
      if(S.negTags.some(function(t){return t.en===en;}))S.negTags=S.negTags.filter(function(t){return t.en!==en;});
      // 删除关联图片索引（智能处理）
      if(_tagImgIndex[en]){var __imgs=_tagImgIndex[en];for(var __i=0;__i<__imgs.length;__i++){var __img=__imgs[__i];if(__img.localUrl){var __usedByOther=false;for(var __oe in _tagImgIndex){if(__oe===en)continue;var __oa=_tagImgIndex[__oe];for(var __oj=0;__oj<__oa.length;__oj++){if(__oa[__oj].url===__img.url){__usedByOther=true;break;}}if(__usedByOther)break;}var __inGallery=_galleryImages&&_galleryImages.some(function(x){return x.url===__img.url;});var __inAlbum=false;for(var __ai=0;__ai<_albumData.length;__ai++){if(_albumData[__ai].images.some(function(x){return x.url===__img.url;})){__inAlbum=true;break;}}if(!__usedByOther&&!__inGallery&&!__inAlbum){var __parts=__img.localUrl.split('/');var __fn=__parts[__parts.length-1];api('/api/tag-img/delete',{method:'POST',body:{filename:__fn}});}}}delete _tagImgIndex[en];localStorage.setItem('grimoire2_tagimgs',JSON.stringify(_tagImgIndex));}
      fetch('/api/custom-tags/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({category:cat,subcategory:sc,en:en})}).then(function(r){return r.json();}).then(function(r){
        if(r.ok)ok++;else fail++;
        deleteNext();
      }).catch(function(){fail++;deleteNext();});
    }
    deleteNext();
  });
  el('btn-browse-tags-cancel').addEventListener('click',function(){el('modal-browse-tags').style.display='none';});
  el('modal-browse-tags').addEventListener('click',function(e){if(e.target===this)this.style.display='none';});
}

// 标签卡片设置弹窗
function _trimTagImgIndexToLimit(){
  var changed=false;
  for(var en in _tagImgIndex){
    var arr=_tagImgIndex[en];
    while(arr.length>_tagMaxImgs){
      var dropped=arr.pop();
      if(dropped&&dropped.localUrl){
        var _otherRef=false;
        for(var _oe in _tagImgIndex){
          if(_oe===en)continue;
          for(var _oi=0;_oi<_tagImgIndex[_oe].length;_oi++){
            if(_tagImgIndex[_oe][_oi].url===dropped.url){_otherRef=true;break;}
          }
          if(_otherRef)break;
        }
        if(!_otherRef){
          var _inGallery=_galleryImages&&_galleryImages.some(function(x){return x.url===dropped.url;});
          var _inAlbum=false;
          for(var _ai=0;_ai<_albumData.length;_ai++){
            if(_albumData[_ai].images.some(function(x){return x.url===dropped.url;})){_inAlbum=true;break;}
          }
          if(!_inGallery&&!_inAlbum){
            var _parts=dropped.localUrl.split('/');var _fn=_parts[_parts.length-1];
            api('/api/tag-img/delete',{method:'POST',body:{filename:_fn}});
          }
        }
      }
      changed=true;
    }
  }
  if(changed){localStorage.setItem('grimoire2_tagimgs',JSON.stringify(_tagImgIndex));if(!S.isSearching)renderGrid();}
}
el('btn-tag-card-save').addEventListener('click',function(){
  var v=parseInt(el('tag-card-max-imgs').value);
  if(isNaN(v)||v<1)v=1;
  if(v>20)v=20;
  var old=_tagMaxImgs;
  _tagMaxImgs=v;
  _saveTagMaxImgs();
  // 如果缩小了上限，立即清理超出的图片
  if(v<old)_trimTagImgIndexToLimit();
  el('modal-tag-card-settings').style.display='none';
  toast('已设置每卡片最多 '+v+' 张图片');
});
el('btn-tag-card-close').addEventListener('click',function(){el('modal-tag-card-settings').style.display='none';});
el('modal-tag-card-settings').addEventListener('click',function(e){if(e.target===this)this.style.display='none';});

// 标签卡片图片加载失败时：隐藏图片，触发保存到 tag_assets，保存成功后重新渲染
function _tagCardImgError(imgEl,tagEn){
  imgEl.style.display='none';
  if(!tagEn||!_tagImgIndex||!_tagImgIndex[tagEn])return;
  var arr=_tagImgIndex[tagEn];
  if(!arr.length)return;
  var first=arr[0];
  // 如果已经有 localUrl 但仍然加载失败，不再重试
  if(first.localUrl)return;
  // 异步保存到 tag_assets，完成后重新渲染
  _saveTagImageForTagIndex(first.url,function(){
    if(!S.isSearching)renderGrid();
  });
}

document.addEventListener('DOMContentLoaded',init);


