self.__webideTypeChecker=function(ts,files,libs,resolveModuleName,formatDiagnostics){
  const api=[
    'declare module "@webide/engine" {',
    ' export class Vector3 { x:number; y:number; z:number; constructor(x?:number,y?:number,z?:number); set(x:number,y:number,z:number):this; copy(v:Vector3):this; clone():Vector3; add(v:Vector3):this; subtract(v:Vector3):this; multiplyScalar(v:number):this; dot(v:Vector3):number; cross(v:Vector3):Vector3; length():number; distanceTo(v:Vector3):number; normalize():this; }',
    ' export interface Transform { position:Vector3; rotation:Vector3; scale:Vector3; forward:Vector3; right:Vector3; }',
    ' export class Entity { id:string; name:string; transform:Transform; get<T extends Component>(type:new (...args:any[])=>T):T; addComponent<T extends Component>(type:new (...args:any[])=>T):T; getComponents():Component[]; }',
    ' export interface Collision { normal:Vector3; penetration:number; point:Vector3; }',
    ' export class Component { entity:Entity; transform:Transform; enabled:boolean; onStart():void; onUpdate(deltaTime:number):void; onStop():void; onMessage(channel:string,payload:unknown,senderId:string|null):void; onCollisionEnter(other:Entity,hit:Collision|null):void; onCollisionStay(other:Entity,hit:Collision|null):void; onCollisionExit(other:Entity,hit:Collision|null):void; onTriggerEnter(other:Entity,hit:Collision|null):void; onTriggerStay(other:Entity,hit:Collision|null):void; onTriggerExit(other:Entity,hit:Collision|null):void; sendMessage(targetId:string,channel:string,payload:unknown):void; }',
    ' export class Rigidbody extends Component { velocity:Vector3; angularVelocity:Vector3; mass:number; drag:number; angularDrag:number; restitution:number; friction:number; useGravity:boolean; isKinematic:boolean; continuous:boolean; move(velocity:Vector3,deltaTime?:number):void; addForce(force:Vector3):void; addTorque(torque:Vector3):void; setVelocity(velocity:Vector3):void; applyImpulse(impulse:Vector3):void; }',
    ' export class Collider extends Component { isTrigger:boolean; offset:Vector3; }',
    ' export class BoxCollider extends Collider { size:Vector3; }',
    ' export class SphereCollider extends Collider { radius:number; }',
    ' export const Input:{isPressed(name:string):boolean;getAxis(negative:string,positive:string):number;getVector(left:string,right:string,forward:string,back:string):Vector3};',
    ' export const Time:{deltaTime:number;elapsed:number;frame:number};',
    ' export const Physics:{gravity:Vector3;fixedTimeStep:number;maxSubsteps:number;solverIterations:number;setGravity(value:Vector3):void};',
    ' export const Engine:{log(...values:unknown[]):void;warn(...values:unknown[]):void;error(...values:unknown[]):void;findEntity(idOrName:string):Entity|null;getEntities():Entity[];sendMessage(targetId:string|null,channel:string,payload:unknown,senderId?:string|null):void;broadcast(channel:string,payload:unknown,senderId?:string|null):void;onMessage(channel:string,callback:(payload:unknown,senderId:string|null,targetId:string|null)=>void,entityId?:string|null):number;offMessage(id:number):boolean};',
    '}',
    'type Vector3 = import("@webide/engine").Vector3; declare const Vector3: typeof import("@webide/engine").Vector3;',
    'type Component = import("@webide/engine").Component; declare const Component: typeof import("@webide/engine").Component;',
    'type Entity = import("@webide/engine").Entity;',
    'type Rigidbody = import("@webide/engine").Rigidbody; declare const Rigidbody: typeof import("@webide/engine").Rigidbody;',
    'type Collider = import("@webide/engine").Collider; declare const Collider: typeof import("@webide/engine").Collider;',
    'type BoxCollider = import("@webide/engine").BoxCollider; declare const BoxCollider: typeof import("@webide/engine").BoxCollider;',
    'type SphereCollider = import("@webide/engine").SphereCollider; declare const SphereCollider: typeof import("@webide/engine").SphereCollider;',
    'declare const Input: typeof import("@webide/engine").Input;',
    'declare const Time: typeof import("@webide/engine").Time;',
    'declare const Physics: typeof import("@webide/engine").Physics;',
    'declare const Engine: typeof import("@webide/engine").Engine;',
    'declare function exposed(target:Object,propertyKey:string|symbol):void; declare function exposed():PropertyDecorator;',
    'declare const serialized: typeof exposed;',
    'declare function setTimeout(handler:(...args:any[])=>void,timeout?:number,...args:any[]):number;',
    'declare function clearTimeout(id:number):void;'
  ].join("\n");
  const sources=new Map([...files].map(([name,text])=>["/project/"+name,text]));
  sources.set("/project/@webide-engine.d.ts",api);
  for(const [fileName,text] of files){
    const source=ts.createSourceFile(fileName,text,ts.ScriptTarget.Latest,true);
    const visit=node=>{
      let specifier=null;
      if(ts.isImportDeclaration(node)||ts.isExportDeclaration(node))specifier=node.moduleSpecifier?.text;
      else if(ts.isImportTypeNode(node)&&ts.isLiteralTypeNode(node.argument))specifier=node.argument.literal.text;
      else if(ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword&&node.arguments[0]?.kind===ts.SyntaxKind.StringLiteral)specifier=node.arguments[0].text;
      if(specifier!==null&&specifier!=="@webide/engine"&&!specifier.startsWith("."))throw new Error("外部パッケージ "+specifier+" はWorkerに同梱されていません。相対モジュールか @webide/engine を使用してください。");
      ts.forEachChild(node,visit);
    };
    visit(source);
  }
  const libraries=new Map(Object.entries(libs).map(([name,text])=>["/vendor/"+name,text]));
  const options={target:ts.ScriptTarget.ES2017,module:ts.ModuleKind.CommonJS,moduleResolution:ts.ModuleResolutionKind.Node10,lib:["lib.es2017.d.ts"],experimentalDecorators:true,useDefineForClassFields:false,strict:false,noEmit:true,skipLibCheck:true,types:[],allowJs:true,checkJs:false};
  const normalize=name=>String(name).split("\\").join("/").replace(/\/+/g,"/");
  const host={
    getCurrentDirectory:()=>"/project",
    getDefaultLibFileName:()=>"/vendor/lib.es2017.d.ts",
    getDefaultLibLocation:()=>"/vendor",
    fileExists:name=>sources.has(normalize(name))||libraries.has(normalize(name)),
    readFile:name=>sources.get(normalize(name))??libraries.get(normalize(name)),
    getSourceFile:(name,languageVersion)=>{const text=host.readFile(name);return text===undefined?undefined:ts.createSourceFile(name,text,languageVersion,true,name.endsWith(".js")?ts.ScriptKind.JS:ts.ScriptKind.TS);},
    writeFile:()=>{},
    directoryExists:name=>["/","/project","/vendor"].includes(normalize(name)),
    getDirectories:()=>[],
    getCanonicalFileName:name=>normalize(name),
    useCaseSensitiveFileNames:()=>true,
    getNewLine:()=>String.fromCharCode(10)
  };
  host.resolveModuleNames=(moduleNames,containingFile)=>moduleNames.map(specifier=>{
    if(specifier==="@webide/engine")return{resolvedFileName:"/project/@webide-engine.d.ts",extension:ts.Extension.Dts};
    try{
      const parent=normalize(containingFile).replace("/project/","");
      const resolved=resolveModuleName(specifier,parent,files);
      const extension=resolved.endsWith(".js")||resolved.endsWith(".mjs")?ts.Extension.Js:resolved.endsWith(".tsx")?ts.Extension.Tsx:ts.Extension.Ts;
      return{resolvedFileName:"/project/"+resolved,extension};
    }catch{return undefined;}
  });
  const roots=[...files.keys()].map(name=>"/project/"+name);
  roots.push("/project/@webide-engine.d.ts");
  const program=ts.createProgram({rootNames:roots,options,host});
  const diagnostics=ts.getPreEmitDiagnostics(program).filter(item=>item.category===ts.DiagnosticCategory.Error);
  if(diagnostics.length){const details=diagnostics.map(item=>formatDiagnostics(ts,[item],item.file?.fileName||"Game Scripts")).join("\n");throw new TypeError("TypeScript型チェックに失敗しました:\n"+details);}
};
