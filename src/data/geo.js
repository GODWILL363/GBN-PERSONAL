// data/geo.js — country codes and capital-city coordinates used by the open-data sources
// (UN M49 numeric codes, UN Comtrade reporter codes, DHS Program codes, capital lat/lon for NASA POWER)

// UN M49 numeric codes (UN SDG Global Database, UN Comtrade)
const M49 = {
  GH:288,NG:566,ZA:710,KE:404,ET:231,EG:818,TZ:834,UG:800,SN:686,CI:384,MA:504,TN:788,RW:646,AO:24,
  CM:120,ZM:894,ZW:716,BW:72,NA:516,MZ:508,MG:450,MW:454,DZ:12,LY:434,SD:729,TD:148,ML:466,NE:562,
  BF:854,BJ:204,GN:324,LS:426,SZ:748,MU:480,CV:132,SC:690,GA:266,CG:178,CD:180,
  US:840,CA:124,BR:76,MX:484,AR:32,CL:152,CO:170,PE:604,
  DE:276,GB:826,FR:250,IT:380,ES:724,NL:528,CH:756,SE:752,NO:578,PL:616,
  CN:156,JP:392,IN:356,KR:410,SG:702,ID:360,PK:586,BD:50,
  SA:682,AE:784,TR:792,IL:376,AU:36,NZ:554,
};
// UN Comtrade uses its own reporter codes for a few countries
const COMTRADE_OVERRIDE = { US:842, FR:251, IN:699, CH:757, NO:579 };
const comtradeCode = (cc) => COMTRADE_OVERRIDE[cc] || M49[cc] || null;

// DHS Program country codes differ from ISO for a few countries
const DHS_OVERRIDE = { NA:"NM", MG:"MD", NE:"NI", IN:"IA", BW:"BT" };
const dhsCode = (cc) => DHS_OVERRIDE[cc] || cc;

// Capital-city coordinates [lat, lon] (NASA POWER point queries)
const CAPITALS = {
  GH:[5.60,-0.19],NG:[9.08,7.40],ZA:[-25.75,28.19],KE:[-1.29,36.82],ET:[9.03,38.74],EG:[30.04,31.24],
  TZ:[-6.16,35.75],UG:[0.35,32.58],SN:[14.69,-17.45],CI:[6.83,-5.29],MA:[34.02,-6.84],TN:[36.81,10.18],
  RW:[-1.95,30.06],AO:[-8.84,13.23],CM:[3.87,11.52],ZM:[-15.39,28.32],ZW:[-17.83,31.05],BW:[-24.65,25.91],
  NA:[-22.56,17.08],MZ:[-25.97,32.57],MG:[-18.88,47.51],MW:[-13.96,33.79],DZ:[36.75,3.06],LY:[32.89,13.19],
  SD:[15.50,32.56],TD:[12.13,15.06],ML:[12.64,-8.00],NE:[13.51,2.11],BF:[12.37,-1.52],BJ:[6.50,2.60],
  GN:[9.64,-13.58],LS:[-29.31,27.48],SZ:[-26.31,31.14],MU:[-20.16,57.50],CV:[14.93,-23.51],SC:[-4.62,55.45],
  GA:[0.42,9.47],CG:[-4.26,15.24],CD:[-4.44,15.27],
  US:[38.90,-77.04],CA:[45.42,-75.70],BR:[-15.79,-47.88],MX:[19.43,-99.13],AR:[-34.60,-58.38],CL:[-33.45,-70.67],
  CO:[4.71,-74.07],PE:[-12.05,-77.04],
  DE:[52.52,13.40],GB:[51.51,-0.13],FR:[48.86,2.35],IT:[41.90,12.50],ES:[40.42,-3.70],NL:[52.37,4.90],
  CH:[46.95,7.45],SE:[59.33,18.07],NO:[59.91,10.75],PL:[52.23,21.01],
  CN:[39.90,116.41],JP:[35.68,139.69],IN:[28.61,77.21],KR:[37.57,126.98],SG:[1.35,103.82],ID:[-6.21,106.85],
  PK:[33.68,73.05],BD:[23.81,90.41],SA:[24.71,46.68],AE:[24.45,54.38],TR:[39.93,32.86],IL:[31.77,35.21],
  AU:[-35.28,149.13],NZ:[-41.29,174.78],
};

export { M49, comtradeCode, dhsCode, CAPITALS };
