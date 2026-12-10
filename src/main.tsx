import React, {useEffect, useState} from "react";
import {createRoot} from "react-dom/client";
import App from "./App";
import ScaleLab from "./lab/ScaleLab";
import "./style.css";
import "./lab/lab.css";
const isLab=()=>location.hash.startsWith("#/lab");
function Root(){
 const [lab,setLab]=useState(isLab());
 useEffect(()=>{const f=()=>setLab(isLab());addEventListener("hashchange",f);return()=>removeEventListener("hashchange",f)},[]);
 return lab?<ScaleLab/>:<><App/><a className="lab-entry" href="#/lab">Scale Lab · millions of rows →</a></>;
}
createRoot(document.getElementById("root")!).render(<React.StrictMode><Root/></React.StrictMode>);
