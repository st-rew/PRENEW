# Neutral local OAuth integration. No production account or secret.
import base64, hashlib, http.cookiejar, json, os, ssl, time, urllib.error, urllib.parse, urllib.request
from html.parser import HTMLParser
base="https://localhost:8443"
opener=urllib.request.build_opener(urllib.request.HTTPSHandler(context=ssl._create_unverified_context()), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
basic="Basic "+base64.b64encode(b"neutral:neutral-test-only").decode()
def call(path, method="GET", body=None, auth=None, form=False):
    headers={}
    if auth: headers["Authorization"]=auth
    data=None
    if body is not None:
        headers["Content-Type"]="application/x-www-form-urlencoded" if form else "application/json"
        data=(urllib.parse.urlencode(body) if form else json.dumps(body)).encode()
    req=urllib.request.Request(base+path,data=data,headers=headers,method=method)
    try: r=opener.open(req,timeout=30)
    except urllib.error.HTTPError as error: r=error
    with r: return r.status,r.headers,r.read().decode()
def rpc(token,area="mcp"):
    return call("/mcp.php","POST",{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"context_settings_view","arguments":{"area":area}}},"Bearer "+token)
class Inputs(HTMLParser):
    def __init__(self): super().__init__(); self.fields={}; self.links=[]; self.key=""; self.in_key=False
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=="input" and a.get("name"):self.fields[a["name"]]=a.get("value","")
        if tag=="a" and a.get("href"):self.links.append(a["href"])
        if tag=="textarea" and a.get("id")=="renderer-grant":self.in_key=True
    def handle_endtag(self,tag):
        if tag=="textarea":self.in_key=False
    def handle_data(self,data):
        if self.in_key:self.key+=data
def parsed(body): p=Inputs();p.feed(body);return p
legacy=open("/tmp/d1-oauth-legacy").read().strip()
status,_,body=rpc(legacy)
assert status==200 and "structuredContent" in json.loads(body)["result"], "legacy authorization after migration"
print("PASS existing schema-20 access token after program update")
status,_,body=call("/oauth-metadata.php?kind=issuer")
assert status==200 and "refresh_token" in json.loads(body)["grant_types_supported"]
redirect="https://client.example.test/callback"
status,_,body=call("/oauth.php?kind=register","POST",{"redirect_uris":[redirect],"token_endpoint_auth_method":"none"})
assert status==201
registration=json.loads(body);client=registration["client_id"]
assert "refresh_token" in registration["grant_types"]
verifier="A"*48
challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
resource=base+"/mcp.php"
def authorize(state):
    fields={"client_id":client,"redirect_uri":redirect,"response_type":"code","code_challenge_method":"S256","code_challenge":challenge,"resource":resource,"scope":"read settings:propose","state":state}
    status,_,body=call("/authorize.php?"+urllib.parse.urlencode(fields),auth=basic)
    assert status==200 and "erneuert" in body, "personal consent page"
    p=parsed(body)
    status,_,body=call("/authorize.php","POST",{"csrf":p.fields["csrf"],"pending":p.fields["pending"],"action":"approve"},basic,True)
    assert status==200,"personal approval"
    link=next(x for x in parsed(body).links if x.startswith(redirect))
    query=urllib.parse.parse_qs(urllib.parse.urlsplit(link).query)
    assert query["state"]==[state] and query["iss"]==[base]
    status,headers,body=call("/oauth.php?kind=token","POST",{"grant_type":"authorization_code","client_id":client,"redirect_uri":redirect,"code":query["code"][0],"code_verifier":verifier,"resource":resource},form=True)
    assert status==200 and headers.get("Cache-Control")=="no-store" and headers.get("Pragma")=="no-cache","token response and cache safety"
    answer=json.loads(body)
    assert answer["token_type"]=="Bearer" and answer["scope"]=="read settings:propose"
    return answer
def refresh(answer,resource_value=resource):
    status,_,body=call("/oauth.php?kind=token","POST",{"grant_type":"refresh_token","client_id":client,"resource":resource_value,"refresh_token":answer["refresh_token"]},form=True)
    return status,json.loads(body)
first=authorize("neutral-1")
assert rpc(first["access_token"])[0]==200
time.sleep(first["expires_in"]+1)
status,headers,_=rpc(first["access_token"])
assert status==401 and 'error="invalid_token"' in headers.get("WWW-Authenticate","")
assert refresh(first,"https://wrong.example.test/mcp.php")[0]==400
status,next_token=refresh(first)
assert status==200 and next_token["refresh_token"]!=first["refresh_token"] and next_token["access_token"]!=first["access_token"]
assert rpc(next_token["access_token"])[0]==200
print("PASS actual OAuth metadata, registration, personal consent, PKCE, expired access, refresh without login, MCP read")
assert refresh(first)[0]==400 and rpc(next_token["access_token"])[0]==401 and refresh(next_token)[0]==400
print("PASS actual replay detection revokes full token family")
third=authorize("neutral-2")
status,_,_=call("/oauth.php?kind=revoke","POST",{"client_id":client,"token":third["refresh_token"]},form=True)
assert status==200 and rpc(third["access_token"])[0]==401 and refresh(third)[0]==400
assert rpc(legacy)[0]==200
print("PASS refresh revocation does not revoke unrelated legacy authorization")
status,_,body=call("/renderer.php",auth=basic)
assert status==200 and "600 Sekunden" in body
p=parsed(body)
status,_,body=call("/renderer.php","POST",{"csrf":p.fields["csrf"],"operation":"open"},basic,True)
assert status==200
grant=parsed(body).key.strip()
assert grant.startswith("personal_")
status,_,body=call("/renderer.php","POST",{"action":"form"},"Context-Personal "+grant)
assert status==200 and json.loads(body)["status"]=="form"
assert call("/renderer.php","POST",{"action":"form"},"Bearer "+legacy)[0]==403
print("PASS actual personal key issue/validate, separate MCP bearer denied")
assert os.path.exists(os.environ["D1_PRIVATE"]+"/data/originals/neutral/fixture.md")
print("PASS legacy original still present")
