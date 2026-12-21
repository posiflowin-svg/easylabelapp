"""Generate original monochrome pictograms for the Easy Label template collection.
Run with Python 3 + Inkscape if artwork needs regeneration. No runtime dependency."""
import base64, json, subprocess, tempfile
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
# A small vector line-art vocabulary, deliberately not certification symbols.
paths={
'shirt':'M7 5 3 8 1.8 14 6.5 16 8 12 8 25 22 25 22 12 23.5 16 28.2 14 27 8 23 5 19 3 15 7 11 3Z M11 3 15 10 19 3 M15 10V25 M16.5 13h3.5v4h-3.5',
'dress':'M10 3 8 8 11.5 12 10.5 15 4 26 Q15 30 26 26L19.5 15 18.5 12 22 8 20 3 17 5Q15 9 13 5Z M11 15H19 M13 17 10 25 M17 17 20 25',
'baby':'M9 3 5 6 2 11 6 14 8 11 8 20 12 26Q15 29 18 26L22 20V11L24 14 28 11 25 6 21 3 18 6Q15 9 12 6Z M8 20Q15 16 22 20 M12 23H18',
'fabric':'M6 3H22Q27 3 27 8V22Q27 27 22 27H6Q2 27 2 23V7Q2 3 6 3Z M7 3V27 M12 5V25 M17 5V25 M22 5V25',
'shoe':'M3 16Q7 17 10 10L13 4 19 7 20 13 26 17Q29 18 28 23H2V20Z M2 23V26H28V23 M11 11 17 14 M10 15 16 18 M4 20H26',
'bag':'M5 9H25L28 27H2Z M10 9V6Q10 2 15 2Q20 2 20 6V9 M9 14V19 M21 14V19 M8 23H22',
'glasses':'M2 11H28 M3 12Q1 13 3 20Q4 23 10 22Q14 21 14 14L12 12Z M17 12Q15 13 17 20Q18 23 24 22Q28 21 28 14L26 12Z M14 15Q15 12 16 15 M3 11 1 7 M27 11 29 7',
'diamond':'M4 9 9 3H21L26 9 15 27Z M4 9H26 M9 3 12 9 15 27 18 9 21 3 M12 9H18',
'watch':'M11 2H19L21 10V20L19 28H11L9 20V10Z M15 6V8 M15 22V24 M15 15V10 M15 15 19 17 M23 13V17',
'basket':'M3 12H27L24 26H6Z M7 12 12 4 M23 12 18 4 M10 16 11 22 M15 16V22 M20 16 19 22',
'fruit':'M15 10Q11 3 6 8Q0 12 5 22Q8 28 15 25Q22 28 25 22Q30 12 24 8Q19 4 15 10Z M15 10V4 M15 5Q20 0 25 3Q21 8 15 5',
'grain':'M6 27 24 3 M16 13Q4 13 7 6Q15 6 16 13Z M20 9Q10 9 14 2Q21 2 20 9Z M12 19Q1 18 4 12Q11 12 12 19Z M14 17Q23 6 28 13Q26 20 14 17Z M9 23Q18 14 24 20Q22 27 9 23Z',
'leaf':'M4 25Q0 7 11 5Q18 5 26 2Q28 19 18 24Q11 28 4 25Z M4 25 22 8 M10 19 8 10 M15 14 23 15',
'milk':'M10 2H20V6L23 10V28H7V10L10 6Z M10 6H20 M7 10H23 M8 15H22V23H8Z M11 19H19',
'box':'M2 9 15 3 28 9V24L15 29 2 24Z M2 9 15 15 28 9 M15 15V29 M8.5 6 22 12V19',
'meal':'M4 17Q4 27 15 27Q26 27 26 17Z M2 17H28 M8 12Q5 9 8 6Q11 3 8 1 M15 12Q12 9 15 6Q18 3 15 1 M22 12Q19 9 22 6Q25 3 22 1',
'coffee':'M4 11H23V19Q23 25 14 25Q4 25 4 19Z M23 13H26Q30 13 28 18Q27 20 23 20 M2 28H26 M10 8Q7 5 10 2 M17 8Q14 5 17 2',
'burger':'M3 12Q4 3 15 3Q26 3 27 12Z M3 14H27 M3 18 8 16 13 19 18 16 23 19 27 16 M3 21H27V24Q27 27 23 27H7Q3 27 3 24Z M9 8h1 M15 6h1 M20 9h1',
'bakery':'M2 19Q4 8 12 7Q15 3 18 7Q26 8 28 19L25 25 20 22 15 26 10 22 5 25Z M7 12 10 22 M12 7 15 26 M18 7 20 22 M23 12 25 25',
'cake':'M4 14H26V25H4Z M2 27H28 M4 17Q7 20 10 17Q13 20 16 17Q19 20 22 17L26 17 M11 14V7H19V14 M15 7Q10 4 15 1Q20 4 15 7Z',
'icecream':'M8 15 15 28 22 15 M5 15Q1 11 6 8Q6 3 12 3Q16 0 20 5Q27 5 25 10Q29 14 23 15Z M11 20 19 17 M13 24 17 22',
'drink':'M6 8H24L21 27H9Z M5 8H25 M18 8 20 2 26 2 M9 13H22 M12 19V21 M17 16V18',
'snow':'M15 2V28 M4 8 26 22 M4 22 26 8 M11 5 15 9 19 5 M11 25 15 21 19 25 M5 12 10 12 8 7 M25 18 20 18 22 23 M5 18 10 18 8 23 M25 12 20 12 22 7',
'fish':'M3 15Q10 4 22 15Q10 26 3 15Z M22 15 28 9V21Z M7 15h1 M15 10 12 15 15 20 M9 10 13 5 18 10',
'medical':'M8 6H22V10H27V27H3V10H8Z M10 6V3H20V6 M12 13H18V17H22V21H18V25H12V21H8V17H12Z',
'bottle':'M10 3H20V7H18V10Q24 11 24 15V27H6V15Q6 11 12 10V7H10Z M6 16H24 M9 20H21 M9 23H21',
'scissors':'M8 19 24 2 13 22 M22 19 6 2 17 22 M8 19Q1 19 2 25Q4 29 9 26Q13 23 8 19Z M22 19Q29 19 28 25Q26 29 21 26Q17 23 22 19Z',
'phone':'M7 2H23Q25 2 25 4V26Q25 28 23 28H7Q5 28 5 26V4Q5 2 7 2Z M5 7H25 M5 23H25 M12 5H18 M13 26H17',
'plug':'M10 2V10 M20 2V10 M6 10H24V16Q24 22 15 22Q6 22 6 16Z M15 22V28 M10 14H20',
'computer':'M3 4H27V21H3Z M13 21V26 M17 21V26 M9 27H21 M6 7H24V18H6Z',
'home':'M2 13 15 2 28 13 M5 11V28H25V11 M12 28V19H18V28 M8 14H12V18H8Z M19 14H23V18H19Z',
'camera':'M3 9H27V24H3Z M8 9 10 5H20L22 9 M22 12H24',
'tool':'M5 4Q2 10 9 14L21 27Q24 29 27 26Q29 23 26 21L14 9Q14 2 7 2L11 7 8 10Z M22 23 24 25',
'chair':'M7 3H23V15H7Z M5 15H25V20H5Z M8 20V28 M22 20V28 M8 7H22',
'cup':'M5 5H22V18Q22 25 13.5 25Q5 25 5 18Z M22 8H26Q29 8 27 15Q26 18 22 18 M3 28H25',
'tile':'M3 3H27V27H3Z M3 15H27 M15 3V27 M5 5 13 13 M17 17 25 25',
'gift':'M4 12H26V27H4Z M2 8H28V12H2Z M15 8V27 M15 8Q4 8 6 4Q8 0 15 8Q22 0 24 4Q26 8 15 8Z',
'toy':'M3 3H15V15H3Z M15 15H27V27H15Z M18 3 27 12H18Z M3 20Q8 13 13 20Q8 28 3 20Z',
'book':'M15 6Q9 1 2 4V25Q9 22 15 27Q21 22 28 25V4Q21 1 15 6Z M15 6V27 M5 8 11 9 M5 13 11 14 M19 9 25 8 M19 14 25 13',
'flower':'M15 15Q6 15 7 9Q2 5 7 2Q12 0 15 7Q18 0 23 2Q28 5 23 9Q24 15 15 15Z M15 15V28 M15 23Q5 23 6 18Q13 17 15 23 M15 26Q25 25 25 20Q19 19 15 26',
'car':'M3 15 6 8H24L27 15V24H3Z M3 15H27 M6 8 9 4H21L24 8 M5 24V28H9V24 M21 24V28H25V24 M6 19H10 M20 19H24',
'wheel':'M15 2V6 M15 24V28 M2 15H6 M24 15H28 M7 7 10 10 M20 20 23 23 M7 23 10 20 M20 10 23 7',
'plant':'M8 19H22L20 28H10Z M5 19H25 M15 19V5 M15 13Q2 13 3 3Q14 2 15 13 M15 16Q28 14 27 5Q17 5 15 16',
'paw':'M8 18Q12 12 15 16Q18 12 22 18Q26 26 21 27Q18 28 15 25Q12 28 9 27Q4 26 8 18Z',
'truck':'M2 6H18V23H2Z M18 12H24L28 17V23H18Z M21 14H24L27 18H21Z M7 28H9 M22 28H24 M4 10H14',
}
extra={'watch':'<circle cx="15" cy="15" r="8"/>','camera':'<circle cx="15" cy="16" r="5"/>','wheel':'<circle cx="15" cy="15" r="13"/><circle cx="15" cy="15" r="8"/><circle cx="15" cy="15" r="3"/>','paw':'<ellipse cx="5" cy="12" rx="3" ry="4"/><ellipse cx="11" cy="7" rx="3" ry="4"/><ellipse cx="19" cy="7" rx="3" ry="4"/><ellipse cx="25" cy="12" rx="3" ry="4"/>','truck':'<circle cx="7.5" cy="24" r="3"/><circle cx="23" cy="24" r="3"/>','flower':'<circle cx="15" cy="10" r="2.2"/>'}
def render(item):
    key, d=item
    svg=f'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="-1 -1 32 32"><g fill="none" stroke="#000" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="{d}"/>{extra.get(key,"")}</g></svg>'
    with tempfile.TemporaryDirectory() as td:
        source=Path(td)/'art.svg'; target=Path(td)/'art.png';source.write_text(svg)
        subprocess.run(['inkscape',str(source),'--export-filename='+str(target),'--export-width=256','--export-height=256'],check=True,capture_output=True)
        from PIL import Image
        import io
        image=Image.open(target).convert('RGBA')
        # Strip metadata and save optimised, hard black edges with alpha.
        out=io.BytesIO();image.save(out,format='PNG',optimize=True)
        return key,base64.b64encode(out.getvalue()).decode()
if __name__=='__main__':
    with ThreadPoolExecutor(max_workers=5) as pool: result=dict(pool.map(render,paths.items()))
    dest=Path(__file__).resolve().parent.parent/'data'/'industryArtwork.json'
    dest.write_text(json.dumps(result,separators=(',',':')))
    print('Original pictograms:',len(result),dest.stat().st_size,'bytes')
