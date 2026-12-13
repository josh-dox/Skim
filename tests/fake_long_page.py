"""A stand-in YouTube results page with 60 videos, each with a timed transcript, for scrolling tests."""
import json
N=60
cards="".join(f'''<ytd-video-renderer style="display:flex;gap:12px;margin:24px 0;width:960px">
 <a href="/watch?v=VID{i:03d}" style="display:block;width:360px;height:202px;background:#444"></a>
 <a id="video-title" href="/watch?v=VID{i:03d}" style="color:#fff">How to study for exams, part {i}</a></ytd-video-renderer>''' for i in range(N))
RESULTS_HTML=f'''<!DOCTYPE html><html><head><script>ytcfg.set({{"INNERTUBE_API_KEY":"KEY123","INNERTUBE_CLIENT_VERSION":"2.20261201.01.00"}});</script></head>
<body style="background:#0f0f0f;color:#fff;font-family:Arial;margin:0"><div style="position:fixed;left:0;top:0;bottom:0;width:240px;background:#181818"></div>
<div id="contents" style="padding:20px 20px 20px 420px">{cards}</div></body></html>'''
calls={"player":[], "gemini":[], "watch":[]}
lines="".join(f'<text start="{t}" dur="5">{"Welcome back to the channel. " if t<45 else "Use active recall and spaced repetition to study for exams. "}</text>' for t in range(0,600,5))
XML=f'<?xml version="1.0"?><transcript>{lines}</transcript>'
def route(r):
    u=r.request.url
    if "/results" in u: return r.fulfill(body=RESULTS_HTML, content_type="text/html")
    if "/youtubei/v1/player" in u:
        vid=json.loads(r.request.post_data)["videoId"]; calls["player"].append((vid, "key=KEY123" in u))
        return r.fulfill(body=json.dumps({"videoDetails":{"title":f"How to study for exams {vid}","author":"Chan","lengthSeconds":"600","shortDescription":"study for exams"},
            "captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"languageCode":"en","baseUrl":f"https://www.youtube.com/api/timedtext?v={vid}&lang=en"}]}}}), content_type="application/json")
    if "timedtext" in u: return r.fulfill(body=XML, content_type="text/xml")
    if "/watch?v=" in u: calls["watch"].append(u); return r.fulfill(status=404, body="")
    if "generativelanguage" in u:
        body=json.loads(r.request.post_data); prompt=body["contents"][0]["parts"][0]["text"]
        calls["gemini"].append(("[0:30]" in prompt or "[0:45]" in prompt))
        ans={"verdict":"Solid study method","summary":"Explains active recall.","promotion":"none","promo_note":"","title_overpromises":"no","filler":"some","depth":"basic","concrete_takeaways":3,"intro_ends_at":"[0:45]","topic_match":"exact","answers_search_directly":True,"answer_at":"[3:42]","answer_label":"Explains active recall"}
        return r.fulfill(body=json.dumps({"candidates":[{"content":{"parts":[{"text":json.dumps(ans)}]}}]}), content_type="application/json")
    return r.fulfill(status=404, body="")
