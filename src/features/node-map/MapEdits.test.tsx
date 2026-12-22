// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect,it,vi } from "vitest";
import { MapEdits, MapHistory } from "./MapEdits";
import type { MapData,MapEdit,MapNode } from "./model";
import { useNodeMap } from "./store";
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
const mocks=vi.hoisted(()=>({edit:vi.fn(),flush:vi.fn().mockResolvedValue(undefined),reload:vi.fn().mockResolvedValue(undefined),bump:vi.fn()}));
vi.mock("../../lib/access",()=>({READ_ONLY:false}));
vi.mock("../../lib/ipc",()=>({ipc:{nodeMapEdit:mocks.edit},toAppError:(e:unknown)=>({message:String(e)})}));
vi.mock("../../stores/workspace",()=>({useWorkspace:{getState:()=>({bumpData:mocks.bump,bumpEditor:mocks.bump,reloadTree:mocks.reload})}}));
vi.mock("../editor/flushRegistry",()=>({flushAllEditors:mocks.flush}));
const node=(id:string):MapNode=>({id,title:id,kind:"page",workspaceId:"w",parentId:null,icon:null,count:0,favorite:false,archived:false,createdAt:"",updatedAt:"",recordId:null,databaseId:null,tags:[],values:{}});
const data:MapData={nodes:[node("a"),node("b")],edges:[],properties:[],totalNodes:2,truncated:false};
it("saves pending editors before editing and passes the server inverse to undo; a failed edit creates no undo step",async()=>{
 useNodeMap.setState({undo:[],redo:[],pins:{},editBusy:false,editError:""});
 const host=document.createElement("div");document.body.append(host);const root=createRoot(host);
 const inverse:MapEdit={kind:"blocks",changes:[{pageId:"a",blockId:"link",dataJson:"{}",position:0,expectedRevision:1}]};
 mocks.edit.mockResolvedValueOnce(inverse).mockResolvedValueOnce({kind:"blocks",changes:[]});
  try{
  await act(async()=>{root.render(<><MapHistory/><MapEdits data={data} selected={["a"]} pair={["a","b"]}/></>);});
  const button=(label:string)=>Array.from(host.querySelectorAll("button")).find(b=>b.textContent===label||b.getAttribute("aria-label")===label)!;
  expect(button("Undo map edit").disabled).toBe(true);
  await act(async()=>button("Apply connection").click());
  expect(mocks.flush).toHaveBeenCalledWith(true);expect(mocks.edit).toHaveBeenNthCalledWith(1,{kind:"reference",source:"a",target:"b"});
  expect(mocks.flush.mock.invocationCallOrder[0]).toBeLessThan(mocks.edit.mock.invocationCallOrder[0]);
  expect(button("Undo map edit").disabled).toBe(false);
  await act(async()=>button("Undo map edit").click());expect(mocks.edit).toHaveBeenNthCalledWith(2,inverse);expect(button("Undo map edit").disabled).toBe(true);
  mocks.edit.mockRejectedValueOnce("Newer content exists");await act(async()=>button("Apply connection").click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Newer content exists");expect(button("Undo map edit").disabled).toBe(true);
 }finally{await act(async()=>root.unmount());host.remove();}
});
it("undoes and redoes node pin, move, and unpin actions including Ctrl+Y redo",async()=>{
 useNodeMap.setState({undo:[],redo:[],pins:{},editBusy:false,editError:""});
 const host=document.createElement("section");host.className="node-map";host.tabIndex=-1;document.body.append(host);const root=createRoot(host);
 try{
  await act(async()=>{root.render(<MapHistory/>);});
  host.focus();
  const button=(label:string)=>Array.from(host.querySelectorAll("button")).find(b=>b.getAttribute("aria-label")===label)!;
  expect(button("Undo map edit").disabled).toBe(true);
  expect(button("Redo map edit").disabled).toBe(true);

  await act(async()=>{useNodeMap.getState().pin("a",{x:10,y:20,z:0});});
  await act(async()=>{useNodeMap.getState().pin("a",{x:30,y:40,z:5});});
  await act(async()=>{useNodeMap.getState().pin("a",{x:30,y:40,z:5});}); // no-op
  await act(async()=>{useNodeMap.getState().pin("a",null);});
  expect(useNodeMap.getState().undo).toHaveLength(3);
  expect(button("Undo map edit").title).toContain("unpin node");

  await act(async()=>{button("Undo map edit").click();});
  expect(useNodeMap.getState().pins.a).toEqual({x:30,y:40,z:5});
  expect(button("Undo map edit").title).toContain("move node");

  await act(async()=>{host.dispatchEvent(new KeyboardEvent("keydown",{key:"z",ctrlKey:true,bubbles:true}));});
  expect(useNodeMap.getState().pins.a).toEqual({x:10,y:20,z:0});

  await act(async()=>{host.dispatchEvent(new KeyboardEvent("keydown",{key:"y",ctrlKey:true,bubbles:true}));});
  expect(useNodeMap.getState().pins.a).toEqual({x:30,y:40,z:5});

  await act(async()=>{host.dispatchEvent(new KeyboardEvent("keydown",{key:"z",ctrlKey:true,shiftKey:true,bubbles:true}));});
  expect(useNodeMap.getState().pins.a).toBeUndefined();
 }finally{await act(async()=>root.unmount());host.remove();}
});
