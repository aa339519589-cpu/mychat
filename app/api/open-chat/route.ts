export async function POST(req:Request){
 try{
 const {key,model,messages}=await req.json()
 if(typeof key!=="string"||!key||typeof model!=="string"||!Array.isArray(messages)||messages.length>100)return Response.json({error:"Invalid request"},{status:400})
 const upstream=await fetch("https://os.openmathmodel.org/v1/chat/completions",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+key},body:JSON.stringify({model,messages:messages.filter(m=>["user","assistant"].includes(m.role)).map(m=>({role:m.role,content:String(m.content).slice(0,100000)})),stream:true}),signal:AbortSignal.timeout(120000)})
 if(!upstream.ok)return Response.json({error:"Upstream request failed"},{status:upstream.status})
 return new Response(upstream.body,{headers:{"content-type":"text/event-stream","cache-control":"no-store"}})
 }catch{return Response.json({error:"Request failed"},{status:502})}
}
