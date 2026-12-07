import { DatabaseSync } from 'node:sqlite';
export function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec("CREATE TABLE states(id TEXT PRIMARY KEY, login TEXT); INSERT INTO states VALUES ('a','a'),('b','b'),('c','c')");
 const DB={prepare(query){
  const stmt=()=>sql.prepare(query);let params=[];
  return {bind(...p){params=p;return this},async run(){return {meta:stmt().run(...params)}},async all(){return {results:stmt().all(...params)}},async first(){return stmt().get(...params)}}
 },async batch(stmts){sql.exec('BEGIN');try{const res=await Promise.all(stmts.map(s=>s.run()));sql.exec('COMMIT');return res}catch(e){sql.exec('ROLLBACK');throw e}}};
 return {DB,sql}
}
export const user=id=>id==='admin'?{role:'admin'}:{role:'player',stateId:id,login:id};
