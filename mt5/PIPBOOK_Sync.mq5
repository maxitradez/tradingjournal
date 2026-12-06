#property strict
#property version   "1.00"
#property description "PIPBOOK read-only MT5 history synchronizer"

input string PIPBOOK_CONNECTION_TOKEN = "";
input string PIPBOOK_PUBLISHABLE_KEY = "sb_publishable_K3aYoy23xLxLpYfX94i_Mg_DwxyWscV";
input string PIPBOOK_ENDPOINT = "https://dnhpoimokvmpwvlvtqrh.supabase.co/functions/v1/mt5-sync";
input int    SYNC_INTERVAL_SECONDS = 60;
input int    SERVER_UTC_OFFSET_HOURS = 0;
input int    HTTP_TIMEOUT_MS = 20000;
input int    DEAL_BATCH_SIZE = 250;

string g_state_file = "";

string JsonEscape(string value)
{
   StringReplace(value, "\\", "\\\\");
   StringReplace(value, "\"", "\\\"");
   StringReplace(value, "\r", "");
   StringReplace(value, "\n", "\\n");
   StringReplace(value, "\t", "\\t");
   return value;
}

string ULongText(ulong value)
{
   return StringFormat("%I64u", value);
}

string DealTimeIso(datetime server_time)
{
   datetime utc_time = (datetime)((long)server_time - (long)SERVER_UTC_OFFSET_HOURS * 3600);
   MqlDateTime parts;
   TimeToStruct(utc_time, parts);
   return StringFormat("%04d-%02d-%02dT%02d:%02d:%02dZ",
      parts.year, parts.mon, parts.day, parts.hour, parts.min, parts.sec);
}

string DealJson(ulong ticket)
{
   long order_ticket = HistoryDealGetInteger(ticket, DEAL_ORDER);
   long position_id = HistoryDealGetInteger(ticket, DEAL_POSITION_ID);
   long deal_time = HistoryDealGetInteger(ticket, DEAL_TIME);
   long deal_time_msc = HistoryDealGetInteger(ticket, DEAL_TIME_MSC);
   long deal_type = HistoryDealGetInteger(ticket, DEAL_TYPE);
   long entry_type = HistoryDealGetInteger(ticket, DEAL_ENTRY);
   long magic = HistoryDealGetInteger(ticket, DEAL_MAGIC);
   long reason = HistoryDealGetInteger(ticket, DEAL_REASON);

   string symbol = HistoryDealGetString(ticket, DEAL_SYMBOL);
   if(symbol == "")
      symbol = "ACCOUNT";

   string comment = HistoryDealGetString(ticket, DEAL_COMMENT);

   double volume = HistoryDealGetDouble(ticket, DEAL_VOLUME);
   double price = HistoryDealGetDouble(ticket, DEAL_PRICE);
   double profit = HistoryDealGetDouble(ticket, DEAL_PROFIT);
   double commission = HistoryDealGetDouble(ticket, DEAL_COMMISSION);
   double swap = HistoryDealGetDouble(ticket, DEAL_SWAP);
   double fee = HistoryDealGetDouble(ticket, DEAL_FEE);

   string server_time_text = TimeToString((datetime)deal_time, TIME_DATE|TIME_SECONDS);

   return StringFormat(
      "{\"deal_ticket\":\"%s\",\"order_ticket\":\"%I64d\",\"position_id\":\"%I64d\",\"symbol\":\"%s\",\"deal_type\":\"%I64d\",\"entry_type\":\"%I64d\",\"volume\":\"%s\",\"price\":\"%s\",\"profit\":\"%s\",\"commission\":\"%s\",\"swap\":\"%s\",\"fee\":\"%s\",\"occurred_at\":\"%s\",\"occurred_at_msc\":\"%I64d\",\"magic_number\":\"%I64d\",\"deal_comment\":\"%s\",\"reason\":\"%I64d\",\"raw_payload\":{\"deal_time_server\":\"%s\"}}",
      ULongText(ticket),
      order_ticket,
      position_id,
      JsonEscape(symbol),
      deal_type,
      entry_type,
      DoubleToString(volume, 8),
      DoubleToString(price, 10),
      DoubleToString(profit, 8),
      DoubleToString(commission, 8),
      DoubleToString(swap, 8),
      DoubleToString(fee, 8),
      DealTimeIso((datetime)deal_time),
      deal_time_msc,
      magic,
      JsonEscape(comment),
      reason,
      JsonEscape(server_time_text)
   );
}

ulong LoadLastTicket()
{
   int handle = FileOpen(g_state_file, FILE_READ|FILE_TXT|FILE_COMMON);
   if(handle == INVALID_HANDLE)
      return 0;

   string value = FileReadString(handle);
   FileClose(handle);
   long parsed = StringToInteger(value);
   if(parsed < 0)
      return 0;
   return (ulong)parsed;
}

void SaveLastTicket(ulong ticket)
{
   int handle = FileOpen(g_state_file, FILE_WRITE|FILE_TXT|FILE_COMMON);
   if(handle == INVALID_HANDLE)
   {
      Print("PIPBOOK: Could not save sync cursor. The next sync may re-send older deals; server-side deduplication will protect the journal.");
      return;
   }
   FileWriteString(handle, ULongText(ticket));
   FileClose(handle);
}

bool SendBatch(string deals_json, ulong batch_last_ticket)
{
   string payload = "{\"action\":\"sync\",\"deals\":[" + deals_json + "]}";
   char request[];
   char response[];
   string response_headers;

   int copied = StringToCharArray(payload, request, 0, WHOLE_ARRAY, CP_UTF8);
   if(copied > 0)
      ArrayResize(request, copied - 1);

   string headers = "Content-Type: application/json\r\n";
   headers += "apikey: " + PIPBOOK_PUBLISHABLE_KEY + "\r\n";
   headers += "x-pipbook-token: " + PIPBOOK_CONNECTION_TOKEN + "\r\n";

   ResetLastError();
   int status = WebRequest("POST", PIPBOOK_ENDPOINT, headers, HTTP_TIMEOUT_MS,
      request, response, response_headers);

   if(status == -1)
   {
      Print("PIPBOOK: WebRequest failed. Error ", GetLastError(),
         ". Add https://dnhpoimokvmpwvlvtqrh.supabase.co to MT5 Tools > Options > Expert Advisors > Allow WebRequest.");
      return false;
   }

   string response_text = CharArrayToString(response, 0, -1, CP_UTF8);
   if(status < 200 || status >= 300)
   {
      Print("PIPBOOK: Sync rejected (HTTP ", status, "): ", response_text);
      return false;
   }

   SaveLastTicket(batch_last_ticket);
   Print("PIPBOOK: Sent deal batch through ticket ", ULongText(batch_last_ticket), ". Server response: ", response_text);
   return true;
}

void SyncHistory()
{
   if(PIPBOOK_CONNECTION_TOKEN == "")
   {
      Print("PIPBOOK: Add your connection token in the EA inputs.");
      return;
   }

   datetime from_time = 0;
   datetime to_time = TimeCurrent();
   if(!HistorySelect(from_time, to_time))
   {
      Print("PIPBOOK: Could not select MT5 account history. Error ", GetLastError());
      return;
   }

   ulong last_ticket = LoadLastTicket();
   int total = HistoryDealsTotal();
   ulong tickets[];
   ArrayResize(tickets, total);
   int found = 0;

   for(int i = 0; i < total; i++)
   {
      ulong ticket = HistoryDealGetTicket(i);
      if(ticket > last_ticket)
      {
         tickets[found] = ticket;
         found++;
      }
   }

   ArrayResize(tickets, found);
   if(found == 0)
      return;

   ArraySort(tickets);

   int total_new = ArraySize(tickets);
   int cursor = 0;
   while(cursor < total_new)
   {
      int count = MathMin(DEAL_BATCH_SIZE, total_new - cursor);
      string batch = "";
      ulong batch_last_ticket = last_ticket;

      for(int j = 0; j < count; j++)
      {
         ulong ticket = tickets[cursor + j];
         if(batch != "")
            batch += ",";
         batch += DealJson(ticket);
         batch_last_ticket = ticket;
      }

      if(!SendBatch(batch, batch_last_ticket))
         return;

      last_ticket = batch_last_ticket;
      cursor += count;
   }
}

int OnInit()
{
   if(SYNC_INTERVAL_SECONDS < 15)
   {
      Print("PIPBOOK: Set SYNC_INTERVAL_SECONDS to at least 15.");
      return INIT_PARAMETERS_INCORRECT;
   }

   if(DEAL_BATCH_SIZE < 1 || DEAL_BATCH_SIZE > 500)
   {
      Print("PIPBOOK: DEAL_BATCH_SIZE must be between 1 and 500.");
      return INIT_PARAMETERS_INCORRECT;
   }

   string account_login = ULongText((ulong)AccountInfoInteger(ACCOUNT_LOGIN));
   string account_server = AccountInfoString(ACCOUNT_SERVER);
   StringReplace(account_server, " ", "_");
   StringReplace(account_server, "/", "_");
   StringReplace(account_server, ":", "_");
   g_state_file = "PIPBOOK_MT5_" + account_login + "_" + account_server + "_" + StringSubstr(PIPBOOK_CONNECTION_TOKEN, 0, 12) + ".txt";

   Print("PIPBOOK MT5 sync started. Read-only mode; no trade actions are performed.");
   if(!EventSetTimer(SYNC_INTERVAL_SECONDS))
   {
      Print("PIPBOOK: Could not start sync timer. Error ", GetLastError());
      return INIT_FAILED;
   }

   SyncHistory();
   return INIT_SUCCEEDED;
}

void OnTimer()
{
   SyncHistory();
}

void OnDeinit(const int reason)
{
   EventKillTimer();
   Print("PIPBOOK MT5 sync stopped.");
}
