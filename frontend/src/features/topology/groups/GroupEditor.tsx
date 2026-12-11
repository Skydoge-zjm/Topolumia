import { useState } from "react";
import { api } from "@/shared/lib/api";
import { SelectMenu } from "@/shared/ui/SelectMenu";
import { ResearchDialog } from "@/features/research/components/ResearchUi";
import { text } from "@/features/research/model";
import { useUnsavedChanges } from "@/shared/ui/useUnsavedChanges";
import { confirmDiscard } from "@/shared/ui/confirm";
import type { Group, ResearchNode } from "@/features/research/model";
export function GroupEditor({ group, groups, nodes, initialMembers = [], en, onClose, onSaved }: { group?: Group; groups: Group[]; nodes: ResearchNode[]; initialMembers?: string[]; en: boolean; onClose: () => void; onSaved: (group: Group) => void }) {
  const [name,setName]=useState(group?.core.nodeName??""),[summary,setSummary]=useState(group?.core.summary??""),[category,setCategory]=useState(group?.core.category??""),[tags,setTags]=useState(group?.core.tags?.join(", ")??"");
  const [parentId,setParent]=useState(""),[members,setMembers]=useState(initialMembers),[search,setSearch]=useState(""),[page,setPage]=useState(0),[dirty,setDirty]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState("");
  useUnsavedChanges(dirty&&!saving);
  const filtered=nodes.filter(node=>text(node.label,en).toLowerCase().includes(search.toLowerCase())),shown=filtered.slice(page*20,page*20+20);
  const cancel = async () => {
    if (saving || dirty && !(await confirmDiscard(en))) return;
    onClose();
  };
  return <ResearchDialog title={en?group?"Edit group information":"New node group":group?"编辑组信息":"新建节点组"} onClose={() => void cancel()}><form className="research-form" onSubmit={async event=>{
    event.preventDefault();setSaving(true);setError("");
    try{const core={nodeName:name,summary,category,tags:tags.split(/[,，\n]/).map(tag=>tag.trim()).filter(Boolean)};const result=await api<{group:Group}>("/api/research-groups"+(group?"/"+encodeURIComponent(group.id)+"/core":""),{method:group?"PATCH":"POST",body:JSON.stringify(group?{patch:core,expectedCoreRevision:(group as Group&{coreRevision:number}).coreRevision}:{core,members:members.map(nodeId=>({nodeId})),parentId:parentId||null,...(parentId?{expectedParentRevision:groups.find(item=>item.id===parentId)?.membershipRevision}:{})})});setDirty(false);onSaved(result.group);}catch(cause){setError(cause instanceof Error?cause.message:String(cause));}finally{setSaving(false);}
  }}>
    <label>{en?"Group name":"组名称"}<input autoFocus required maxLength={240} value={name} onChange={event=>{setName(event.target.value);setDirty(true);}} /></label>
    <details className="group-optional-fields"><summary>{en?"Description, category and tags":"说明、类别与标签（可选）"}</summary><label>{en?"Description":"组说明"}<textarea rows={3} maxLength={4000} value={summary} onChange={event=>{setSummary(event.target.value);setDirty(true);}} /></label><label>{en?"Category · your own label":"类别 · 自由填写"}<input maxLength={80} placeholder={en?"Ablation, papers, research topic…":"例如：消融实验、文献集合、研究主题"} value={category} onChange={event=>{setCategory(event.target.value);setDirty(true);}} /></label><label>{en?"Tags · comma separated":"标签 · 逗号分隔"}<input value={tags} onChange={event=>{setTags(event.target.value);setDirty(true);}} /></label></details>
    {!group&&<><label>{en?"Parent group":"上级组"}<SelectMenu ariaLabel={en?"Parent group":"上级组"} value={parentId} onChange={value=>{setParent(value);setDirty(true);}} options={[{value:"",label:en?"No parent":"无上级组"},...groups.map(item=>({value:item.id,label:item.core.nodeName}))]} /></label><details open={members.length>0}><summary>{en?"Choose members (optional)":"选择成员（可选）"} · {members.length}</summary><label>{en?"Find members":"查找成员"}<input value={search} onChange={event=>{setSearch(event.target.value);setPage(0);}} /></label><div className="research-member-list">{shown.map(node=><label key={node.id}><input type="checkbox" checked={members.includes(node.id)} onChange={event=>{setMembers(event.target.checked?[...members,node.id]:members.filter(id=>id!==node.id));setDirty(true);}}/><span>{text(node.label,en)}<small>{node.kind}</small></span></label>)}</div>{filtered.length>20&&<div className="group-pagination"><button type="button" className="button" disabled={!page} onClick={()=>setPage(page-1)}>{en?"Previous":"上一页"}</button><span>{page+1} / {Math.ceil(filtered.length/20)}</span><button type="button" className="button" disabled={(page+1)*20>=filtered.length} onClick={()=>setPage(page+1)}>{en?"Next":"下一页"}</button></div>}</details></>}
    {error&&<p role="alert">{error}</p>}<footer><button type="button" className="button" disabled={saving} onClick={() => void cancel()}>{en?"Cancel":"取消"}</button><button className="button primary" disabled={saving}>{saving?(en?"Saving…":"保存中…"):(en?"Save group":"保存节点组")}</button></footer>
  </form></ResearchDialog>;
}
