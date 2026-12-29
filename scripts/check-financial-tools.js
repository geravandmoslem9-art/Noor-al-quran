"use strict";
const fs=require("node:fs");
const vm=require("node:vm");
const file="public/financial-tools.html";
const html=fs.readFileSync(file,"utf8");
const start=html.indexOf("<script>");
const end=html.indexOf("</script>",start);
if(start<0||end<0||html.indexOf("<script>",start+1)>=0) throw new Error("Expected one inline script");
new vm.Script(html.slice(start+8,end),{filename:file+":inline-script"});
for(const term of ["loanAmount","loanRate","loanMonths","calcLoan","depositAmount","depositRate","depositMonths","calcDeposit","financial-tools.html","پرداخت مستقیم قبض در نورالقرآن فعال نیست"]) {
 if(!html.includes(term)) throw new Error("Financial tools page missing "+term);
}
const banking=fs.readFileSync("public/banking.html","utf8");
const menu=fs.readFileSync("public/index.html","utf8");
const sw=fs.readFileSync("public/sw.js","utf8");
if(!banking.includes("/financial-tools.html")||!menu.includes("/financial-tools.html")||!sw.includes("/financial-tools.html")) throw new Error("Financial tools links or offline cache missing");
console.log("Loan/deposit calculators, bill payment status, banking menu link, and offline shell validated.");
