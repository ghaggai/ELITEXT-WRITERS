// @vitest-environment jsdom
import React from "react";
import {describe,it,expect,vi,afterEach} from "vitest";
import {render,screen,fireEvent,cleanup,act} from "@testing-library/react";
import {Btn} from "./busy-button";
import {activity} from "./activity";

afterEach(cleanup);
const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r});return {promise,resolve}};

describe("busy button",()=>{
 it("runs a slow save once however many times it is clicked, and shows it is working",async()=>{
  const job=deferred(),save=vi.fn(()=>job.promise);
  render(<Btn className="btn" onClick={save}>Save</Btn>);
  const button=screen.getByRole("button",{name:"Save"});
  fireEvent.click(button);fireEvent.click(button);fireEvent.click(button);
  expect(save).toHaveBeenCalledTimes(1);
  expect(button.getAttribute("aria-busy")).toBe("true");
  expect(button.className).toBe("btn busy");
  await act(async()=>{activity.writes++;job.resolve();await job.promise});
  expect(button.getAttribute("aria-busy")).toBeNull();
  expect(button.className).toBe("btn done");
  fireEvent.click(button);
  expect(save).toHaveBeenCalledTimes(2);
 });
 it("does not mark done when an error was reported or nothing was saved",async()=>{
  render(<><Btn className="btn" onClick={async()=>{activity.writes++;activity.errors++}}>Fails</Btn><Btn className="btn" onClick={async()=>{}}>Reads</Btn></>);
  for(const name of ["Fails","Reads"]){
   const button=screen.getByRole("button",{name});
   await act(async()=>{fireEvent.click(button)});
   expect(button.className).toBe("btn");
  }
 });
 it("leaves ordinary buttons alone",()=>{
  const open=vi.fn();
  render(<Btn onClick={open}>Open</Btn>);
  const button=screen.getByRole("button",{name:"Open"});
  fireEvent.click(button);fireEvent.click(button);
  expect(open).toHaveBeenCalledTimes(2);
  expect(button.getAttribute("aria-busy")).toBeNull();
 });
});
