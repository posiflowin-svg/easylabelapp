const router=require('express').Router();
const packs=require('../data/demoPackages.json');
router.get('/',(req,res)=>res.json(packs.map(({id,name,fnb,products})=>({id,name,fnb,count:products.length}))));
router.get('/:id',(req,res)=>{const p=packs.find(x=>x.id===req.params.id);if(!p)return res.sendStatus(404);res.json({...p,bills:p.bills.map(b=>({...b,date:new Date(Date.now()-b.daysAgo*86400000).toISOString()}))});});
module.exports=router;
