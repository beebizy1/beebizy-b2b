import { toDateTimeLocalInputInZone, fromDateTimeLocalInputInZone, localTimeZone } from "@/lib/datetime";
export function downloadText(
  name: string,
  text: string,
  type = "application/json",
) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
export function dateInput(value:string,timeZone=localTimeZone()){if(!value||!Number.isFinite(Date.parse(value)))return "";return toDateTimeLocalInputInZone(value,timeZone);}
export function dateValue(value:string,timeZone=localTimeZone()){return value?fromDateTimeLocalInputInZone(value,timeZone)??"":"";}

export function accessToken() {
  return new URLSearchParams(location.hash.slice(1)).get("access") ?? "";
}
