export const normalizeVietnamese=(value:string)=>value.normalize('NFC').trim().toLocaleLowerCase('vi').replace(/\s+/gu,' ');
// Latin Vietnamese letters only. No accent stripping, underscore conversion or invented syllables.
export function validHeadword(value:string){
 const word=normalizeVietnamese(value);
 return word.length>0&&word.length<=160&&/^[a-zàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]+(?:[ -][a-zàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]+)*$/u.test(word)&&!/[\uFFFD\u200B-\u200D\uFEFF]/u.test(value);
}
export const unique=(items:string[])=>[...new Set(items.map(s=>s.normalize('NFC').trim()).filter(Boolean))];
export function spellingKey(word:string){
 return normalizeVietnamese(word).replace(/oà/g,'òa').replace(/oá/g,'óa').replace(/oả/g,'ỏa').replace(/oã/g,'õa').replace(/oạ/g,'ọa').replace(/oè/g,'òe').replace(/oé/g,'óe').replace(/oẻ/g,'ỏe').replace(/oẽ/g,'õe').replace(/oẹ/g,'ọe').replace(/uỳ/g,'ùy').replace(/uý/g,'úy').replace(/uỷ/g,'ủy').replace(/uỹ/g,'ũy').replace(/uỵ/g,'ụy');
}
