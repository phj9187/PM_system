'use strict';
// 어두운 화면을 골랐으면 첫 화면을 그리기 전에 적용한다. 버튼은 timeline.js에 있다.
try{if(localStorage.getItem('pm-system-look')==='dark')document.documentElement.dataset.look='dark'}catch(_){}
