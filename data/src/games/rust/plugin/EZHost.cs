using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using Network;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Rust;
using UnityEngine;

namespace Oxide.Plugins
{
    // The link between the EZ Host app and the running Rust server. The app puts this file in
    // each server's plugins folder and talks to it over the local command port. It answers only
    // the server console, never players, and it sends nothing anywhere else.
    [Info("EZ Host", "EZ Host", "1.1.0")]
    [Description("Live map, player control, friends list and rates for the EZ Host app")]
    class EZHost : RustPlugin
    {
        #region Settings

        class Settings
        {
            public bool FriendsOnly = false;
            public List<string> Friends = new List<string>();
            public string TurnAwayMessage = "This server is for friends only. Ask the host to add you.";
            public float Gather = 1f;
            public float Pickup = 1f;
            public float Quarry = 1f;
            public float Loot = 1f;
            public float CraftSpeed = 1f;
            public float SmeltSpeed = 1f;
            public float StackSize = 1f;
            public float Scientists = 1f;
            public float DayMinutes = 0f;
            public float NightMinutes = 0f;
        }

        Settings settings = new Settings();
        readonly HashSet<string> friends = new HashSet<string>();
        // Addresses that pressed Join on the invite page, and until when that counts.
        readonly Dictionary<string, float> invited = new Dictionary<string, float>();
        readonly Dictionary<int, float> craftTimes = new Dictionary<int, float>();
        readonly Dictionary<int, int> stackSizes = new Dictionary<int, int>();
        readonly Dictionary<uint, int> smeltSpeeds = new Dictionary<uint, int>();
        float normalDayLength;
        bool ready;

        protected override void LoadDefaultConfig()
        {
            settings = new Settings();
        }

        void ReadSettings()
        {
            Settings read = null;
            try
            {
                if (!Config.Exists()) return;
                Config.Load();
                read = Config.ReadObject<Settings>();
            }
            catch (Exception error)
            {
                PrintWarning("The settings could not be read, so the last ones stay in use: " + error.Message);
            }
            if (read != null) settings = read;
            friends.Clear();
            foreach (var id in settings.Friends ?? new List<string>()) friends.Add(id);
        }

        static float Rate(float value)
        {
            return float.IsNaN(value) ? 1f : Mathf.Clamp(value, 0.1f, 1000f);
        }

        #endregion

        #region Starting and stopping

        void Init()
        {
            ReadSettings();
            WatchDamage();
        }

        void OnServerInitialized()
        {
            foreach (var bp in ItemManager.bpList) craftTimes[bp.targetItem.itemid] = bp.time;
            foreach (var def in ItemManager.itemList) stackSizes[def.itemid] = def.stackable;
            if (TOD_Sky.Instance != null) normalDayLength = TOD_Sky.Instance.Components.Time.DayLengthInMinutes;
            ready = true;
            Apply(1f);
            timer.Every(5f, KeepDayLength);
            timer.Every(20f, SetCrews);
            Puts("EZ Host is connected to this server");
        }

        void Unload()
        {
            if (!ready) return;
            foreach (var bp in ItemManager.bpList) if (craftTimes.ContainsKey(bp.targetItem.itemid)) bp.time = craftTimes[bp.targetItem.itemid];
            foreach (var def in ItemManager.itemList) if (stackSizes.ContainsKey(def.itemid)) def.stackable = stackSizes[def.itemid];
            settings.SmeltSpeed = 1f;
            SetOvens();
            settings.Scientists = 1f;
            SetCrews();
            if (TOD_Sky.Instance != null && normalDayLength > 0f) TOD_Sky.Instance.Components.Time.DayLengthInMinutes = normalDayLength;
        }

        void Apply(float lootBefore)
        {
            var craft = Rate(settings.CraftSpeed);
            foreach (var bp in ItemManager.bpList)
            {
                float time;
                if (craftTimes.TryGetValue(bp.targetItem.itemid, out time)) bp.time = time / craft;
            }
            var stack = Rate(settings.StackSize);
            foreach (var def in ItemManager.itemList)
            {
                int size;
                // Things that come one at a time (weapons, clothes) stay that way, and the
                // stack size of water is what makes a bottle full.
                if (!stackSizes.TryGetValue(def.itemid, out size) || size <= 1 || def.shortname.StartsWith("water")) continue;
                def.stackable = (int)Math.Max(1, Math.Min(int.MaxValue / 2, Math.Round((double)size * stack)));
            }
            SetOvens();
            SetCrews();
            KeepDayLength();
            if (!Mathf.Approximately(Rate(settings.Loot), lootBefore)) ServerMgr.Instance.StartCoroutine(RefillLoot());
        }

        // Fill every crate and barrel nobody has touched yet again, so a new loot rate counts everywhere at once.
        IEnumerator RefillLoot()
        {
            var crates = BaseNetworkable.serverEntities.OfType<LootContainer>().Where(c => !c.HasBeenLooted && !(c is SupplyDrop)).ToArray();
            for (var i = 0; i < crates.Length; i++)
            {
                var crate = crates[i];
                if (crate != null && !crate.IsDestroyed && !crate.HasBeenLooted && crate.inventory != null) crate.SpawnLoot();
                if (i % 40 == 39) yield return null;
            }
        }

        // Days and nights can each have their own length, so the clock runs at two speeds.
        void KeepDayLength()
        {
            var sky = TOD_Sky.Instance;
            if (sky == null || normalDayLength <= 0f) return;
            if (settings.DayMinutes <= 0f && settings.NightMinutes <= 0f)
            {
                if (changedDay) sky.Components.Time.DayLengthInMinutes = normalDayLength;
                changedDay = false;
                return;
            }
            var dayHours = Mathf.Clamp(sky.SunsetTime - sky.SunriseTime, 1f, 23f);
            var hours = sky.IsDay ? dayHours : 24f - dayHours;
            var minutes = sky.IsDay ? settings.DayMinutes : settings.NightMinutes;
            sky.Components.Time.DayLengthInMinutes = minutes > 0f ? Mathf.Max(0.5f, minutes * 24f / hours) : normalDayLength;
            changedDay = true;
        }

        bool changedDay;

        #endregion

        #region Friends list

        object CanUserLogin(string name, string id, string ip)
        {
            if (!settings.FriendsOnly || friends.Contains(id)) return null;
            float until;
            if (invited.TryGetValue(ip ?? "", out until))
            {
                if (until > UnityEngine.Time.realtimeSinceStartup)
                {
                    // One press of Join lets one new person in.
                    invited.Remove(ip);
                    friends.Add(id);
                    Report("invited", id, name, ip);
                    return null;
                }
                invited.Remove(ip);
            }
            Report("refused", id, name, ip);
            return settings.TurnAwayMessage;
        }

        // The app reads these lines from the console.
        void Report(string what, string id, string name, string ip)
        {
            Puts("EZHOST " + Json(new { what, id, name, ip }));
        }

        #endregion

        #region Rates

        void Multiply(Item item, float rate)
        {
            if (item == null || Mathf.Approximately(rate, 1f)) return;
            item.amount = Math.Max(1, (int)Math.Min(int.MaxValue / 2, Math.Ceiling((double)item.amount * rate)));
        }

        void OnDispenserGather(ResourceDispenser dispenser, BasePlayer player, Item item) { Multiply(item, Rate(settings.Gather)); }

        void OnDispenserBonus(ResourceDispenser dispenser, BasePlayer player, Item item) { Multiply(item, Rate(settings.Gather)); }

        void OnGrowableGathered(GrowableEntity plant, Item item, BasePlayer player) { Multiply(item, Rate(settings.Gather)); }

        void OnQuarryGather(MiningQuarry quarry, Item item) { Multiply(item, Rate(settings.Quarry)); }

        void OnExcavatorGather(ExcavatorArm arm, Item item) { Multiply(item, Rate(settings.Quarry)); }

        void OnCollectiblePickup(CollectibleEntity thing, BasePlayer player, bool eat)
        {
            var rate = Rate(settings.Pickup);
            if (Mathf.Approximately(rate, 1f) || thing == null || thing.itemList == null || eat) return;
            // The list can be shared with the next one of its kind, so change a copy.
            thing.itemList = thing.itemList.Select(i => new ItemAmount(i.itemDef, Mathf.Max(1f, Mathf.Ceil(i.amount * rate)))).ToArray();
        }

        void OnLootSpawn(LootContainer crate)
        {
            var rate = Rate(settings.Loot);
            if (Mathf.Approximately(rate, 1f) || crate == null) return;
            NextTick(() =>
            {
                if (crate == null || crate.IsDestroyed || crate.inventory == null || crate.HasBeenLooted) return;
                foreach (var item in crate.inventory.itemList)
                {
                    int size;
                    if (item.IsBlueprint() || !stackSizes.TryGetValue(item.info.itemid, out size) || size <= 1) continue;
                    Multiply(item, rate);
                    item.MarkDirty();
                }
            });
        }

        // How many scientists each place normally has, so a rate can be taken back again.
        class Crew
        {
            public int Most;
            public int TickMin;
            public int TickMax;
            public float Rate = 1f;
            public bool Waiting; // has room for more since the rate changed
            public bool Seen; // somebody was here since the server started
        }

        readonly Dictionary<SpawnGroup, Crew> crews = new Dictionary<SpawnGroup, Crew>();
        readonly HashSet<SpawnGroup> others = new HashSet<SpawnGroup>();

        static bool IsFighter(SpawnGroup.SpawnEntry entry)
        {
            if (entry == null || entry.prefab == null || !entry.prefab.isValid) return false;
            var npc = entry.prefab.GetEntity();
            if (npc == null || npc.ShortPrefabName.Contains("peacekeeper")) return false;
            return npc is ScientistNPC || npc is Rust.Ai.Gen2.ScientistNPC2 || npc is TunnelDweller || npc is UnderwaterDweller;
        }

        // Scientists come from fixed places. Guards and shopkeepers in the safe zones are left alone.
        void SetCrew(SpawnGroup group)
        {
            if (group == null || others.Contains(group)) return;
            Crew crew;
            if (!crews.TryGetValue(group, out crew))
            {
                var safe = group.Monument != null && group.Monument.IsSafeZone;
                if (safe || group.prefabs == null || group.prefabs.Count == 0 || !group.prefabs.All(IsFighter))
                {
                    others.Add(group);
                    return;
                }
                crews[group] = crew = new Crew { Most = group.maxPopulation, TickMin = group.numToSpawnPerTickMin, TickMax = group.numToSpawnPerTickMax };
            }
            var rate = Mathf.Min(Rate(settings.Scientists), 5f);
            if (!Mathf.Approximately(rate, crew.Rate))
            {
                crew.Waiting = rate > crew.Rate;
                crew.Rate = rate;
                group.maxPopulation = Mathf.CeilToInt(crew.Most * rate);
                group.numToSpawnPerTickMin = Mathf.CeilToInt(crew.TickMin * rate);
                group.numToSpawnPerTickMax = Mathf.CeilToInt(crew.TickMax * rate);
            }
            // The extra ones come as soon as somebody is there, not at the place's next turn, which can take
            // half an hour. A place that is still empty is left to Rust: right after a start all of them are.
            if (group.currentPopulation > 0) crew.Seen = true;
            else if (!crew.Seen && World.LoadedFromSave && !group.temporary && !group.WantsTimedSpawn() && PathsReady())
            {
                // Rust only fills these landmarks on a brand new island. After a restart they stay empty
                // until the landmark resets, so give them their people back, once.
                crew.Seen = true;
                crew.Waiting = false;
                group.Fill();
                return;
            }
            if (!crew.Waiting || group.currentPopulation == 0) return;
            crew.Waiting = false;
            if (group.currentPopulation < group.maxPopulation) group.Fill();
        }

        // Nobody can be put on land before the server knows where they can walk.
        static bool PathsReady()
        {
            var paths = Rust.Ai.Gen2.Nav.RustNavigation.Instance;
            return ConVar.AI.move && paths != null && paths.IsDefaultNavmeshBuilt();
        }

        void SetCrews()
        {
            var handler = SingletonComponent<SpawnHandler>.Instance;
            if (handler == null) return;
            // Ships and junk piles come and go, and take their places with them.
            foreach (var gone in crews.Keys.Where(g => g == null).ToArray()) crews.Remove(gone);
            others.RemoveWhere(g => g == null);
            foreach (var group in handler.SpawnGroups.OfType<SpawnGroup>().ToArray()) SetCrew(group);
        }

        void SetCrewsOn(BaseEntity place)
        {
            if (!ready || Mathf.Approximately(Rate(settings.Scientists), 1f)) return;
            foreach (var group in place.GetComponentsInChildren<SpawnGroup>(true)) SetCrew(group);
        }

        void OnEntitySpawned(JunkPile pile) { SetCrewsOn(pile); }

        void OnEntitySpawned(CargoShip ship) { SetCrewsOn(ship); }

        void SetOvens()
        {
            foreach (var oven in BaseNetworkable.serverEntities.OfType<BaseOven>().ToArray()) SetOven(oven);
        }

        void SetOven(BaseOven oven)
        {
            if (oven == null || oven.IsDestroyed) return;
            int normal;
            if (!smeltSpeeds.TryGetValue(oven.prefabID, out normal))
            {
                var prefab = GameManager.server.FindPrefab(oven.PrefabName);
                var original = prefab == null ? null : prefab.GetComponent<BaseOven>();
                normal = original == null ? oven.smeltSpeed : original.smeltSpeed;
                smeltSpeeds[oven.prefabID] = normal;
            }
            oven.smeltSpeed = Math.Max(1, (int)Math.Round(normal * Rate(settings.SmeltSpeed)));
        }

        void OnEntitySpawned(BaseOven oven)
        {
            if (ready && !Mathf.Approximately(Rate(settings.SmeltSpeed), 1f)) SetOven(oven);
        }

        #endregion

        #region Commands from the app

        // Other plugins can change how the whole server writes JSON, so this one keeps its own writer.
        static readonly JsonSerializer writer = JsonSerializer.Create(new JsonSerializerSettings { Formatting = Formatting.None });

        static string Json(object value)
        {
            using (var text = new System.IO.StringWriter())
            {
                writer.Serialize(text, value);
                return text.ToString();
            }
        }

        class Failed : Exception
        {
            public Failed(string message) : base(message) { }
        }

        // Every command gets one argument: JSON in base64, so no name or message can break out of it.
        void Answer(ConsoleSystem.Arg arg, Func<JObject, object> work)
        {
            if (arg.Connection != null || !arg.IsServerside && !arg.IsRcon) return;
            object result;
            try
            {
                var text = arg.GetString(0, "");
                var input = text.Length == 0 ? new JObject() : JObject.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(text)));
                result = new { ok = true, data = work(input) };
            }
            catch (Failed error)
            {
                result = new { ok = false, error = error.Message };
            }
            catch (Exception error)
            {
                PrintError(error.ToString());
                result = new { ok = false, error = "The server could not do that: " + error.Message };
            }
            arg.ReplyWith(Json(result));
        }

        [ConsoleCommand("ezhost.state")]
        void StateCommand(ConsoleSystem.Arg arg)
        {
            Answer(arg, input => new { version = Version.ToString(), ready, world = (int)World.Size, seed = (long)World.Seed, settings = new { settings.FriendsOnly, friends = friends.Count }, scientists = crews.Keys.Where(g => g != null).Sum(g => g.currentPopulation), places = crews.Count, paths = PathsReady() });
        }

        [ConsoleCommand("ezhost.reload")]
        void ReloadCommand(ConsoleSystem.Arg arg)
        {
            Answer(arg, input =>
            {
                var loot = Rate(settings.Loot);
                ReadSettings();
                if (ready) Apply(loot);
                return new { friends = friends.Count };
            });
        }

        [ConsoleCommand("ezhost.invite")]
        void InviteCommand(ConsoleSystem.Arg arg)
        {
            Answer(arg, input =>
            {
                var ip = (string)input["ip"];
                if (string.IsNullOrEmpty(ip)) throw new Failed("No address");
                var minutes = Mathf.Clamp((float?)input["minutes"] ?? 15f, 1f, 60f);
                if (invited.Count > 200) invited.Clear();
                invited[ip] = UnityEngine.Time.realtimeSinceStartup + minutes * 60f;
                return true;
            });
        }

        [ConsoleCommand("ezhost.players")]
        void PlayersCommand(ConsoleSystem.Arg arg)
        {
            Answer(arg, input => new
            {
                time = TOD_Sky.Instance == null ? 0f : Round(TOD_Sky.Instance.Cycle.Hour),
                day = TOD_Sky.Instance == null || TOD_Sky.Instance.IsDay,
                players = BasePlayer.allPlayerList.Where(IsPerson).Select(Brief).ToArray(),
            });
        }

        [ConsoleCommand("ezhost.player")]
        void PlayerCommand(ConsoleSystem.Arg arg)
        {
            Answer(arg, input => Full(Find(input)));
        }

        [ConsoleCommand("ezhost.entities")]
        void EntitiesCommand(ConsoleSystem.Arg arg)
        {
            Answer(arg, input => Entities());
        }

        [ConsoleCommand("ezhost.monuments")]
        void MonumentsCommand(ConsoleSystem.Arg arg)
        {
            Answer(arg, input => TerrainMeta.Path == null ? new object[0] : TerrainMeta.Path.Monuments
                .Where(m => m != null && m.shouldDisplayOnMap && m.displayPhrase != null && !string.IsNullOrEmpty(m.displayPhrase.english))
                .Select(m => (object)new { name = m.displayPhrase.english.Replace("\n", " ").Trim(), type = m.Type.ToString(), safe = m.IsSafeZone, x = Round(m.transform.position.x), z = Round(m.transform.position.z) }).ToArray());
        }

        // Who may use what a plugin offers. "default" is everyone, "admin" is the server's admins.
        [ConsoleCommand("ezhost.permissions")]
        void PermissionsCommand(ConsoleSystem.Arg arg)
        {
            Answer(arg, input => permission.GetPermissions().Distinct().OrderBy(p => p).Select(p => (object)new
            {
                name = p,
                who = permission.GroupHasPermission("default", p) ? "everyone" : permission.GroupHasPermission("admin", p) ? "admins" : "nobody",
            }).ToArray());
        }

        [ConsoleCommand("ezhost.permit")]
        void PermitCommand(ConsoleSystem.Arg arg)
        {
            Answer(arg, input =>
            {
                var name = (string)input["name"] ?? "";
                var who = (string)input["who"];
                if (!permission.PermissionExists(name)) throw new Failed("That plugin is not running, so its rights cannot be changed right now");
                if (who == "everyone") permission.GrantGroupPermission("default", name, null);
                else permission.RevokeGroupPermission("default", name);
                if (who == "everyone" || who == "admins") permission.GrantGroupPermission("admin", name, null);
                else permission.RevokeGroupPermission("admin", name);
                return who;
            });
        }

        [ConsoleCommand("ezhost.do")]
        void DoCommand(ConsoleSystem.Arg arg)
        {
            Answer(arg, Do);
        }

        #endregion

        #region What the app sees

        static float Round(float value)
        {
            return float.IsNaN(value) || float.IsInfinity(value) ? 0f : Mathf.Round(value * 10f) / 10f;
        }

        static bool IsPerson(BasePlayer player)
        {
            return player != null && !player.IsNpc && player.userID.Get() > 76561190000000000UL;
        }

        BasePlayer Find(JObject input)
        {
            ulong id;
            var player = ulong.TryParse((string)input["id"], out id) ? BasePlayer.FindAwakeOrSleepingByID(id) : null;
            if (player == null || player.IsDestroyed) throw new Failed("They have no character on the map right now. They need to join and spawn first.");
            return player;
        }

        object Brief(BasePlayer player)
        {
            var at = player.transform.position;
            return new
            {
                id = player.UserIDString,
                name = player.displayName,
                online = player.IsConnected,
                sleeping = player.IsSleeping(),
                dead = player.IsDead(),
                wounded = player.IsWounded(),
                x = Round(at.x),
                y = Round(at.y),
                z = Round(at.z),
                facing = Round(player.IsConnected ? player.eyes.rotation.eulerAngles.y : player.transform.eulerAngles.y),
                health = Round(player.health),
                safe = safePlayers.Contains(player.userID.Get()),
                hidden = player.isInvisible,
                team = player.currentTeam.ToString(),
            };
        }

        object Full(BasePlayer player)
        {
            var body = player.metabolism;
            return new
            {
                player = Brief(player),
                maxHealth = Round(player.MaxHealth()),
                food = Round(body.calories.value),
                maxFood = Round(body.calories.max),
                water = Round(body.hydration.value),
                maxWater = Round(body.hydration.max),
                bleeding = Round(body.bleeding.value),
                radiation = Round(body.radiation_poison.value),
                temperature = Round(body.temperature.value),
                grid = MapHelper.PositionToString(player.transform.position),
                blueprints = player.PersistantPlayerInfo.unlockedItems == null ? 0 : player.PersistantPlayerInfo.unlockedItems.Count,
                allBlueprints = ItemManager.bpList.Count(bp => bp.userCraftable && !bp.defaultBlueprint),
                main = Items(player.inventory.containerMain),
                belt = Items(player.inventory.containerBelt),
                wear = Items(player.inventory.containerWear),
            };
        }

        static object Items(ItemContainer box)
        {
            if (box == null) return new { size = 0, items = new object[0] };
            return new
            {
                size = box.capacity,
                items = box.itemList.OrderBy(i => i.position).Select(i => (object)new
                {
                    uid = i.uid.Value.ToString(),
                    slot = i.position,
                    item = i.info.shortname,
                    name = i.IsBlueprint() && i.blueprintTargetDef != null ? i.blueprintTargetDef.displayName.english + " blueprint" : string.IsNullOrEmpty(i.name) ? i.info.displayName.english : i.name,
                    icon = i.IsBlueprint() && i.blueprintTargetDef != null ? i.blueprintTargetDef.shortname : i.info.shortname,
                    blueprint = i.IsBlueprint(),
                    amount = i.amount,
                    condition = i.hasCondition && i.maxCondition > 0f ? (int?)Mathf.RoundToInt(i.conditionNormalized * 100f) : null,
                }).ToArray(),
            };
        }

        static string NameOf(ulong id)
        {
            if (id == 0UL) return "";
            var player = BasePlayer.FindAwakeOrSleepingByID(id);
            if (player != null) return player.displayName;
            return ServerMgr.Instance.persistance.GetPlayerName(id) ?? "";
        }

        // Rust also counts sofas, card tables and seats as vehicles; those are not worth showing.
        static bool IsVehicle(BaseEntity entity)
        {
            if (!(entity is BaseVehicle) || entity is BaseVehicleSeat || entity.GetParentEntity() is BaseVehicle) return false;
            return entity.PrefabName.Contains("/vehicles/") || entity.PrefabName.Contains("horse");
        }

        object Entities()
        {
            var list = new List<object>();
            var names = new Dictionary<ulong, string>();
            Func<ulong, string> name = id =>
            {
                string found;
                if (!names.TryGetValue(id, out found)) names[id] = found = NameOf(id);
                return found;
            };
            Action<string, BaseEntity, string, string, object> add = (type, entity, label, owner, more) =>
            {
                var at = entity.transform.position;
                list.Add(new { type, id = entity.net.ID.Value.ToString(), label, owner, x = Round(at.x), z = Round(at.z), more });
            };
            foreach (var thing in BaseNetworkable.serverEntities)
            {
                var entity = thing as BaseEntity;
                if (entity == null || entity.IsDestroyed || entity.net == null) continue;
                if (list.Count > 4000) break;
                if (entity is BuildingPrivlidge)
                {
                    var cupboard = (BuildingPrivlidge)entity;
                    add("base", entity, "", name(entity.OwnerID), new { people = cupboard.authorizedPlayers.Take(12).Select(name).Where(n => n.Length > 0).ToArray(), safeMinutes = Mathf.RoundToInt(Mathf.Min(cupboard.GetProtectedMinutes(), 1000000f)) });
                }
                else if (entity is SleepingBag)
                {
                    var bag = (SleepingBag)entity;
                    if (bag.deployerUserID != 0UL) add("bag", entity, bag.niceName ?? "", name(bag.deployerUserID), null);
                }
                else if (entity is VendingMachine)
                {
                    if (entity.OwnerID != 0UL) add("shop", entity, ((VendingMachine)entity).shopName ?? "", name(entity.OwnerID), null);
                }
                else if (entity is CargoShip) add("cargo", entity, "", "", null);
                else if (entity is PatrolHelicopter) add("heli", entity, "", "", new { health = Mathf.RoundToInt(entity.Health()) });
                else if (entity is CH47Helicopter) add("chinook", entity, "", "", null);
                else if (entity is BradleyAPC) add("bradley", entity, "", "", new { health = Mathf.RoundToInt(entity.Health()) });
                else if (entity is SupplyDrop) add("airdrop", entity, "", "", null);
                else if (entity is HackableLockedCrate) add("crate", entity, "", "", null);
                else if (entity is PlayerCorpse)
                {
                    var corpse = (PlayerCorpse)entity;
                    if (corpse.playerSteamID > 76561190000000000UL) add("body", entity, "", corpse.playerName ?? "", null);
                }
                else if (entity is DroppedItemContainer)
                {
                    var bag = (DroppedItemContainer)entity;
                    if (bag.playerSteamID > 76561190000000000UL) add("backpack", entity, "", bag.playerName ?? "", null);
                }
                else if (IsVehicle(entity))
                {
                    var fuel = ((BaseVehicle)entity).GetFuelSystem();
                    add("vehicle", entity, entity.ShortPrefabName, name(entity.OwnerID), new { fuel = fuel == null ? (int?)null : fuel.GetFuelAmount(), health = Mathf.RoundToInt(entity.Health()) });
                }
            }
            return list;
        }

        #endregion

        #region Players nothing can hurt

        // Only as long as the server runs: nobody should stay like this by accident.
        readonly HashSet<ulong> safePlayers = new HashSet<ulong>();

        void WatchDamage()
        {
            foreach (var hook in new[] { "OnEntityTakeDamage", "OnRunPlayerMetabolism" })
            {
                if (safePlayers.Count > 0) Subscribe(hook);
                else Unsubscribe(hook);
            }
        }

        object OnEntityTakeDamage(BasePlayer player, HitInfo info)
        {
            return player != null && safePlayers.Contains(player.userID.Get()) ? (object)true : null;
        }

        // No hunger, thirst, cold or radiation either.
        object OnRunPlayerMetabolism(PlayerMetabolism body, BasePlayer player, float delta)
        {
            return player != null && safePlayers.Contains(player.userID.Get()) ? (object)true : null;
        }

        #endregion

        #region What the app can do

        // The ground at a spot on the map: on top of land, water, rocks and buildings, never inside them.
        static Vector3 Ground(JObject input)
        {
            var x = (float?)input["x"];
            var z = (float?)input["z"];
            if (x == null || z == null) throw new Failed("Pick a spot on the map");
            var half = World.Size / 2f + 400f;
            var at = new Vector3(Mathf.Clamp(x.Value, -half, half), 0f, Mathf.Clamp(z.Value, -half, half));
            at.y = Mathf.Max(TerrainMeta.HeightMap.GetHeight(at), WaterLevel.GetWaterOrTerrainSurface(at, false, false));
            RaycastHit hit;
            var mask = LayerMask.GetMask("Terrain", "World", "Construction", "Deployed", "Default");
            if (Physics.Raycast(new Vector3(at.x, 900f, at.z), Vector3.down, out hit, 1000f, mask, QueryTriggerInteraction.Ignore) && hit.point.y > at.y) at.y = hit.point.y;
            return at;
        }

        static void Move(BasePlayer player, Vector3 to)
        {
            if (player.IsDead()) throw new Failed(player.displayName + " is dead right now. Try again when they are back.");
            player.EnsureDismounted();
            if (player.HasParent()) player.SetParent(null, true, true);
            player.Teleport(to + Vector3.up * 0.3f);
            player.SendNetworkUpdateImmediate();
        }

        static Item ItemOf(BasePlayer player, JObject input)
        {
            ulong uid;
            var item = ulong.TryParse((string)input["uid"], out uid) ? player.inventory.FindItemByUID(new ItemId(uid)) : null;
            if (item == null) throw new Failed("That item is not there any more");
            return item;
        }

        static ItemDefinition Definition(JObject input)
        {
            var def = ItemManager.FindItemDefinition((string)input["item"] ?? "");
            if (def == null) throw new Failed("Pick an item from the list");
            return def;
        }

        static int Whole(JToken value, int least, int most, int otherwise)
        {
            double number;
            return value != null && double.TryParse(value.ToString(), out number) ? (int)Math.Max(least, Math.Min(most, Math.Round(number))) : otherwise;
        }

        // Animals and enemies, spread out around a spot or a little away from a player.
        object Creatures(string prefab, JObject input)
        {
            var player = input["id"] == null ? null : Find(input);
            var middle = player == null ? Ground(input) : player.transform.position;
            var near = player == null ? 0f : 14f;
            var far = player == null ? 6f : 24f;
            var count = Whole(input["count"], 1, 20, 1);
            var made = 0;
            // A little further out with every miss, so a rock or a pond in the way does not matter.
            for (var tries = 0; made < count && tries < 40 + count * 6; tries++, far += 0.5f)
            {
                var way = Quaternion.Euler(0f, UnityEngine.Random.Range(0f, 360f), 0f) * Vector3.forward * UnityEngine.Random.Range(near, far);
                var spot = Ground(new JObject { ["x"] = middle.x + way.x, ["z"] = middle.z + way.z });
                // Dry, not too steep, and on the ground instead of on a roof or a cliff.
                var land = TerrainMeta.HeightMap.GetHeight(spot);
                if (land < 0.3f || WaterLevel.GetWaterDepth(spot, false, false) > 0.3f || TerrainMeta.HeightMap.GetSlope(spot) > 40f || spot.y - land > 2.5f) continue;
                var creature = GameManager.server.CreateEntity(prefab, spot, Quaternion.Euler(0f, UnityEngine.Random.Range(0f, 360f), 0f));
                if (creature == null) throw new Failed("Rust could not make that");
                creature.enableSaving = false;
                creature.Spawn();
                made++;
            }
            if (made == 0) throw new Failed("There is no open ground there. Pick a flatter spot on land.");
            return new { x = Round(middle.x), z = Round(middle.z), count = made };
        }

        object Do(JObject input)
        {
            switch ((string)input["action"])
            {
                case "heal":
                {
                    var player = Find(input);
                    if (player.IsWounded()) player.StopWounded();
                    player.SetHealth(player.MaxHealth());
                    var body = player.metabolism;
                    body.bleeding.value = 0f;
                    body.poison.value = 0f;
                    body.radiation_level.value = 0f;
                    body.radiation_poison.value = 0f;
                    body.calories.value = body.calories.max;
                    body.hydration.value = body.hydration.max;
                    body.SendChanges();
                    player.SendNetworkUpdate();
                    return Full(player);
                }
                case "vitals":
                {
                    var player = Find(input);
                    var health = (float?)input["health"];
                    var food = (float?)input["food"];
                    var water = (float?)input["water"];
                    if (health != null) player.SetHealth(Mathf.Clamp(health.Value, 1f, player.MaxHealth()));
                    if (food != null) player.metabolism.calories.value = Mathf.Clamp(food.Value, 0f, player.metabolism.calories.max);
                    if (water != null) player.metabolism.hydration.value = Mathf.Clamp(water.Value, 0f, player.metabolism.hydration.max);
                    player.metabolism.SendChanges();
                    player.SendNetworkUpdate();
                    return Full(player);
                }
                case "protect":
                {
                    var player = Find(input);
                    if ((bool?)input["on"] == false) safePlayers.Remove(player.userID.Get());
                    else
                    {
                        safePlayers.Add(player.userID.Get());
                        if (player.IsWounded()) player.StopWounded();
                    }
                    WatchDamage();
                    return Full(player);
                }
                case "hide":
                {
                    var player = Find(input);
                    if (!player.IsConnected) throw new Failed(player.displayName + " needs to be online for that");
                    // The game's own command for admins, run as this player.
                    ConVar.Debugging.invis(new ConsoleSystem.Arg(ConsoleSystem.Option.Server.FromConnection(player.net.connection), "debug.invis " + ((bool?)input["on"] == false ? "false" : "true")));
                    return Full(player);
                }
                case "teleport":
                {
                    var player = Find(input);
                    Move(player, Ground(input));
                    return Brief(player);
                }
                case "teleport-to":
                {
                    var player = Find(input);
                    var other = Find(new JObject { ["id"] = input["target"] });
                    Move(player, other.transform.position);
                    return Brief(player);
                }
                case "give":
                {
                    var player = Find(input);
                    var def = Definition(input);
                    var left = Whole(input["count"], 1, 1000000, 1);
                    var stack = Math.Max(1, def.stackable);
                    if (left / stack > 60) throw new Failed("That is more than fits in their inventory. The most of this item at once is " + stack * 60 + ".");
                    while (left > 0)
                    {
                        var item = ItemManager.Create(def, Math.Min(left, stack), 0UL);
                        if (item == null) throw new Failed("Rust could not make that item");
                        left -= item.amount;
                        item.OnVirginSpawn();
                        if (!player.inventory.GiveItem(item)) item.Drop(player.transform.position + Vector3.up, Vector3.zero);
                    }
                    return Full(player);
                }
                case "item-amount":
                {
                    var player = Find(input);
                    var item = ItemOf(player, input);
                    item.amount = Whole(input["amount"], 1, 1000000, item.amount);
                    item.MarkDirty();
                    return Full(player);
                }
                case "item-repair":
                {
                    var player = Find(input);
                    var item = ItemOf(player, input);
                    if (!item.hasCondition) throw new Failed("That item does not wear out");
                    item.maxCondition = item.info.condition.max;
                    item.condition = item.maxCondition;
                    item.MarkDirty();
                    return Full(player);
                }
                case "item-remove":
                {
                    var player = Find(input);
                    var item = ItemOf(player, input);
                    item.RemoveFromContainer();
                    item.Remove();
                    ItemManager.DoRemoves();
                    return Full(player);
                }
                case "clear":
                {
                    var player = Find(input);
                    player.inventory.Strip();
                    ItemManager.DoRemoves();
                    return Full(player);
                }
                case "learn":
                {
                    var player = Find(input);
                    if ((string)input["item"] == "*")
                    {
                        player.blueprints.UnlockList(ItemManager.bpList.Where(b => b.userCraftable && !b.defaultBlueprint).Select(b => b.targetItem).ToList());
                        return Full(player);
                    }
                    var def = Definition(input);
                    if (def.Blueprint == null || !def.Blueprint.userCraftable) throw new Failed("That item has no blueprint");
                    player.blueprints.Unlock(def);
                    return Full(player);
                }
                case "spawn":
                {
                    var prefab = (string)input["prefab"] ?? "";
                    if (!prefab.StartsWith("assets/") || GameManager.server.FindPrefab(prefab) == null) throw new Failed("This version of Rust does not have that");
                    if ((bool?)input["alive"] == true) return Creatures(prefab, input);
                    Vector3 at;
                    var turn = Quaternion.identity;
                    if (input["id"] != null)
                    {
                        var player = Find(input);
                        turn = Quaternion.Euler(0f, player.eyes.rotation.eulerAngles.y, 0f);
                        at = player.transform.position + turn * Vector3.forward * 6f;
                        at = Ground(new JObject { ["x"] = at.x, ["z"] = at.z });
                        turn *= Quaternion.Euler(0f, 90f, 0f);
                    }
                    else at = Ground(input);
                    var entity = GameManager.server.CreateEntity(prefab, at + Vector3.up * 1.5f, turn);
                    if (entity == null) throw new Failed("Rust could not make that");
                    entity.Spawn();
                    var fuel = Whole(input["fuel"], 0, 5000, 0);
                    var vehicle = entity as BaseVehicle;
                    if (fuel > 0 && vehicle != null) timer.Once(1f, () =>
                    {
                        if (vehicle == null || vehicle.IsDestroyed) return;
                        var tank = vehicle.GetFuelSystem();
                        if (tank != null) tank.AddFuel(fuel);
                    });
                    return new { x = Round(at.x), z = Round(at.z), name = entity.ShortPrefabName };
                }
                case "airdrop":
                {
                    var at = Ground(input);
                    var plane = GameManager.server.CreateEntity("assets/prefabs/npc/cargo plane/cargo_plane.prefab") as CargoPlane;
                    if (plane == null) throw new Failed("Rust could not send a plane");
                    plane.InitDropPosition(at);
                    plane.Spawn();
                    return true;
                }
                case "remove":
                {
                    ulong id;
                    var entity = ulong.TryParse((string)input["entity"], out id) ? BaseNetworkable.serverEntities.Find(new NetworkableId(id)) as BaseEntity : null;
                    if (entity == null || entity is BasePlayer) throw new Failed("That is not there any more");
                    if (!(entity is BaseVehicle || entity is SupplyDrop || entity is HackableLockedCrate || entity is PatrolHelicopter || entity is BradleyAPC || entity is CargoShip || entity is DroppedItemContainer || entity is PlayerCorpse)) throw new Failed("That can only be removed in the game");
                    entity.Kill();
                    return true;
                }
                default:
                    throw new Failed("Unknown action");
            }
        }

        #endregion
    }
}
