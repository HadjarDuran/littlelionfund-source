# Every word on every page of the myICLUB PDF, with its position.
#   python3 dump.py tx.pdf <work>/txparse/words.json
import pdfplumber, sys, json
pdf = pdfplumber.open(sys.argv[1])
out=[]
for pi,page in enumerate(pdf.pages, start=1):
    words = page.extract_words(keep_blank_chars=False, use_text_flow=False, x_tolerance=1.5)
    for w in words:
        out.append({'p':pi,'x0':round(w['x0'],1),'x1':round(w['x1'],1),'top':round(w['top'],1),'text':w['text']})
json.dump(out, open(sys.argv[2],'w'))
print(len(out))
