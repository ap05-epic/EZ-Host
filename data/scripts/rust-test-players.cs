// Only for scripts/rust-plugins-smoke.js. Never shipped with the app.
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json;
using Oxide.Core;
using UnityEngine;

namespace Oxide.Plugins
{
    [Info("EZ Test", "EZ Host", "1.0.0")]
    [Description("Stand-in players and a base, so the app can be tested without anyone joining")]
    class EZTest : RustPlugin
    {
        const ulong First = 76561198000000001UL;

        [ConsoleCommand("eztest.players")]
        void Players(ConsoleSystem.Arg arg)
        {
            var spots = new[] { new Vector3(0, 0, 0), new Vector3(-200, 0, 150), new Vector3(180, 0, -120) };
            var names = new[] { "Test Host", "Test Friend", "Sleeper Sam" };
            foreach (var old in new List<BasePlayer>(BasePlayer.sleepingPlayerList))
                if (old != null && old.userID.Get() >= First && old.userID.Get() < First + 3) old.Kill();
            foreach (var old in new List<BaseNetworkable>(BaseNetworkable.serverEntities))
                if (old is BaseEntity && ((BaseEntity)old).OwnerID == First) old.Kill();
            for (var i = 0; i < 3; i++)
            {
                var player = GameManager.server.CreateEntity("assets/prefabs/player/player.prefab", OnGround(spots[i])) as BasePlayer;
                player.userID = First + (ulong)i;
                player.UserIDString = player.userID.ToString();
                player.displayName = names[i];
                player.Spawn();
                if (i == 2) player.StartSleeping();
                player.inventory.GiveItem(ItemManager.CreateByName("rifle.ak", 1));
                player.inventory.GiveItem(ItemManager.CreateByName("wood", 800));
                player.inventory.GiveItem(ItemManager.CreateByName("stones", 450));
                player.inventory.GiveItem(ItemManager.CreateByName("metal.fragments", 230));
                player.inventory.GiveItem(ItemManager.CreateByName("syringe.medical", 4), player.inventory.containerBelt);
                var hatchet = ItemManager.CreateByName("hatchet", 1);
                hatchet.condition = hatchet.maxCondition * 0.4f;
                player.inventory.GiveItem(hatchet, player.inventory.containerBelt);
                player.inventory.GiveItem(ItemManager.CreateByName("metal.facemask", 1), player.inventory.containerWear);
                player.inventory.GiveItem(ItemManager.CreateByName("hoodie", 1), player.inventory.containerWear);
                if (!BasePlayer.sleepingPlayerList.Contains(player)) BasePlayer.sleepingPlayerList.Add(player);
                BasePlayer.sleepingPlayerLookup[player.userID.Get()] = player;
            }
            foreach (var thing in new Dictionary<string, Vector3>
            {
                ["assets/prefabs/deployable/tool cupboard/cupboard.tool.deployed.prefab"] = new Vector3(20, 0, 20),
                ["assets/prefabs/deployable/sleeping bag/sleepingbag_leather_deployed.prefab"] = new Vector3(24, 0, 20),
            })
            {
                var entity = GameManager.server.CreateEntity(thing.Key, OnGround(thing.Value));
                entity.OwnerID = First;
                var bag = entity as SleepingBag;
                if (bag != null) { bag.deployerUserID = First; bag.niceName = "Beach bag"; }
                entity.Spawn();
                foreach (var part in new Component[] { entity.GetComponent<DestroyOnGroundMissing>(), entity.GetComponent<GroundWatch>() }) if (part) UnityEngine.Object.Destroy(part);
                var cupboard = entity as BuildingPrivlidge;
                if (cupboard != null) cupboard.authorizedPlayers.Add(First);
            }
            arg.ReplyWith("made " + BasePlayer.sleepingPlayerList.Count);
        }

        static Vector3 OnGround(Vector3 at)
        {
            at.y = TerrainMeta.HeightMap.GetHeight(at) + 0.1f;
            return at;
        }

        /// What the game asks before letting someone in: Steam ID, name, address.
        [ConsoleCommand("eztest.login")]
        void Login(ConsoleSystem.Arg arg)
        {
            arg.ReplyWith("result: " + (Interface.CallHook("CanUserLogin", arg.GetString(1), arg.GetString(0), arg.GetString(2)) ?? "let in"));
        }

        /// A bite like a wolf's: Steam ID, damage. Answers with the health left.
        [ConsoleCommand("eztest.bite")]
        void Bite(ConsoleSystem.Arg arg)
        {
            var player = BasePlayer.FindAwakeOrSleepingByID(arg.GetULong(0));
            player.Hurt(arg.GetFloat(1), Rust.DamageType.Bite, null, false);
            arg.ReplyWith("health: " + player.health);
        }

        /// The app's own route needs someone who is really connected; this gives a stand-in just enough of a connection.
        [ConsoleCommand("eztest.hide")]
        void Hide(ConsoleSystem.Arg arg)
        {
            var player = BasePlayer.FindAwakeOrSleepingByID(arg.GetULong(0));
            var line = new Network.Connection { player = player };
            // Only made once someone joins, which is never in this test.
            if (player.net.group.subscribers == null) player.net.group.subscribers = new List<Network.Connection>();
            ConVar.Debugging.invis(new ConsoleSystem.Arg(ConsoleSystem.Option.Server.FromConnection(line), "debug.invis " + arg.GetString(1)));
            arg.ReplyWith("hidden: " + player.isInvisible);
        }

        [ConsoleCommand("eztest.rates")]
        void Rates(ConsoleSystem.Arg arg)
        {
            var player = BasePlayer.FindAwakeOrSleepingByID(First + 1);
            var wood = ItemManager.CreateByName("wood", 10);
            Interface.CallHook("OnDispenserGather", (object)null, player, wood);
            arg.ReplyWith(JsonConvert.SerializeObject(new
            {
                gather10 = wood.amount,
                akCraft = ItemManager.FindItemDefinition("rifle.ak").Blueprint.GetCraftTime(),
                woodStack = ItemManager.FindItemDefinition("wood").stackable,
                akStack = ItemManager.FindItemDefinition("rifle.ak").stackable,
                day = TOD_Sky.Instance.Components.Time.DayLengthInMinutes,
            }));
        }
    }
}
